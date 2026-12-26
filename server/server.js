// APBJA member app server. No outside packages: Node 22 only.
// Data lives in /data (db.json + photos/), never in Git.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const PORT = +process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || '/data';
const PUB = path.join(__dirname, '..', 'public');
const DBF = path.join(DATA, 'db.json'), PHOTOS = path.join(DATA, 'photos'), BACK = path.join(DATA, 'backups'), MEDIA = path.join(DATA, 'media');
const { xlsx, pdf, xlsxBook, pdfBook } = require('./export');
const OTP = process.env.TEST_OTP || '1234';
const FEE = 110; // membership fee in rupees
const BLOODS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const dobOk = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && +d.slice(0, 4) > 1920 && new Date(d) < new Date();
// ---- ID & nominee details (for insurance). Only the member and the admin can see these. ----
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const aadhaarOk = s => /^[2-9]\d{11}$/.test(s) && [...s].reverse().reduce((c, d, i) => VD[c][VP[i % 8][+d]], 0) === 0;
const panOk = s => /^[A-Z]{5}\d{4}[A-Z]$/.test(s);
const emailOk = s => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
const KYC = ['email', 'aadhaar', 'pan', 'nomName', 'nomRel', 'nomPhone'];
const kycDone = m => !!m.kyc && KYC.every(k => m.kyc[k]);
const dueFor = (d, m) => !m.admin && m.status === 'approved' && (!d.districts || !d.districts.length || d.districts.includes(m.district));
const CHANNELS = ["TV9", "NTV", "TV5", "ABN Andhra Jyothi", "ETV Andhra Pradesh", "Sakshi TV", "10TV", "HMTV", "Mahaa News", "iNews", "Raj News", "Prime9 News", "6TV", "V6 News", "T News", "CVR News", "BIG TV", "Swatantra TV", "Bharat Today", "Zee Telugu News", "ABP Desam", "News18 Telugu", "DD Saptagiri", "DD News", "Aaj Tak", "ABP News", "CNN-News18", "India Today", "NDTV", "Republic TV", "Times Now", "TV9 Bharatvarsh", "Zee News"]; // default list; the admin can change it in the app
const chKey = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const media = a => ['satellite', 'cable', 'other'].includes(a.media) ? { media: a.media } : {};
const extra = a => ({ ...media(a), ...(dobOk(a.dob) ? { dob: a.dob } : {}), ...(BLOODS.includes(a.blood) ? { blood: a.blood } : {}) });
const yearNow = () => +new Date().toLocaleString('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric' });
const payYear = p => p ? (p.year || +new Date(p.at).toLocaleString('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric' })) : 0;
const paidNow = m => payYear(m.paid) >= yearNow();
function recordPayment(m, p) { // membership valid till 31 December of the year paid
  const y = yearNow(); p.year = y; p.validTill = y + '-12-31';
  m.payments = m.payments && m.payments.length ? m.payments : (m.paid ? [m.paid] : []);
  m.payments.push(p); m.paid = p;
}
const ADMIN_PHONE = process.env.ADMIN_PHONE || '9959959524';
// Every number here is an admin. Add or remove numbers and push; the server applies it on restart.
const ADMIN_PHONES = ['9959959524', '9494368838'];
for (const d of [DATA, PHOTOS, BACK, MEDIA]) fs.mkdirSync(d, { recursive: true });

const DISTRICTS = ['Alluri Sitharama Raju', 'Anakapalli', 'Anantapuramu', 'Annamayya', 'Bapatla', 'Chittoor', 'East Godavari', 'Eluru', 'Guntur', 'Kakinada', 'Konaseema', 'Krishna', 'Kurnool', 'Markapuram', 'NTR', 'Nandyal', 'Nellore', 'Palnadu', 'Parvathipuram Manyam', 'Polavaram', 'Prakasam', 'Sri Sathya Sai', 'Srikakulam', 'Tirupati', 'Visakhapatnam', 'Vizianagaram', 'West Godavari', 'YSR Kadapa'];
const LEGACY_POSTS = [['Honorary President',1],['General Secretary',1],['Treasurer',1],['Publicity Secretary',1],['Vice President',3],['Joint Secretary',3],['Executive Committee Member',8]];
// Designations. 1 = only one person, 0 = any number. The admin can add extra designations for district or state.
const DPOSTS = [['President',1],['Secretary',1],['Treasurer',1],['Vice President',0],['Joint Secretary',0],['Media Secretary',1],['Executive Committee Member',0]];
const SPOSTS = [['President',1],['General Secretary',1],['Treasurer',1],['Vice President',0],['Secretary',0],['Media Secretary',1],['Executive Committee Member',0]];
// Convening committee: temporary state-level committee until the state committee is formed; the admin dissolves it.
const CPOSTS = [['Convener',1],['Co-Convener',0],['Member',0]];
const dPosts = () => [...DPOSTS, ...(S.extraD || []).map(n => [n, 0])];
const sPosts = () => [...SPOSTS, ...(S.extraS || []).map(n => [n, 0])];
const postOk = (list, p, no) => { const x = list().find(q => q[0] === p); return !!x && (x[1] === 1 ? no === 0 : no >= 1 && no <= 999); };

/* ---------- storage ---------- */
let S;
function blank(o) { return { id:'', phone:'', name:'', org:'', job:'', district:'', area:'', address:'', photo:'', post:'Member', no:0, status:'approved', admin:false, head:null, mid:'', note:'', approvedAt:0, approvedBy:'', ...o }; }
function seed() {
  let rows = [];
  try {
    if (process.env.SEED_B64) rows = JSON.parse(zlib.gunzipSync(Buffer.from(process.env.SEED_B64, 'base64')).toString());
    else if (process.env.SEED_KEY) { // member list, locked with a key that lives only on the server
      const b = Buffer.from(fs.readFileSync(path.join(__dirname, 'seed.enc'), 'utf8'), 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.SEED_KEY, 'hex'), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28));
      rows = JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString());
    }
  } catch (e) { console.error('seed read failed', e.message); }
  let n = 1; const M = [];
  const add = o => { const m = blank({ id: 'm' + (n++), ...o }); M.push(m); return m; };
  add({ phone: ADMIN_PHONE, name: 'APBJA Admin', admin: true, org: 'APBJA', area: 'Andhra Pradesh', mid: '0001' });
  rows.forEach(d => { const single = (LEGACY_POSTS.find(p => p[0] === d.post) || [0,1])[1] === 1;
    add({ phone: d.p, name: d.n, org: d.c, district: 'Anantapuramu', area: d.a, address: d.ad, mid: d.id, note: d.note || '', post: d.post, no: d.post === 'President' || single ? 0 : d.no }); });
  const pr = M.find(m => m.post === 'President'); if (pr) { pr.phone = '8886688864'; pr.note = ''; }
  let mx = Math.max(8000, ...M.map(m => parseInt(m.mid) || 0)); M.forEach(m => { if (!m.mid) m.mid = String(++mx); });
  const msgs = [{ id:'n1', kind:'notice', from:M[0].id, to:M.slice(1).map(m=>m.id), label:'Everyone', title:'Welcome to the APBJA app', body:'All association notices will now come here. Please check your profile, add your photo and see your member ID card.', ts:Date.now(), read:[] }];
  return { members: M, msgs, seq: n, sessions: {} };
}
function load() { try { S = JSON.parse(fs.readFileSync(DBF, 'utf8')); } catch { S = seed(); save(); console.log('new database created with', S.members.length, 'members'); } }
let lastBackup = '';
function save() {
  const tmp = DBF + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(S)); fs.renameSync(tmp, DBF);
  const day = new Date().toISOString().slice(0, 10);
  if (day !== lastBackup) { lastBackup = day; try { fs.copyFileSync(DBF, path.join(BACK, 'db-' + day + '.json'));
    fs.readdirSync(BACK).sort().slice(0, -30).forEach(f => fs.unlinkSync(path.join(BACK, f))); } catch {} }
}
load();
(function ensureAdmins() {
  let changed = false;
  ADMIN_PHONES.forEach(ph => {
    let m = S.members.find(x => x.phone === ph);
    if (!m) { m = blank({ id: 'm' + (S.seq++), phone: ph, admin: true, org: 'APBJA', area: 'Andhra Pradesh', mid: '000' + (S.members.filter(x => x.admin).length + 1), approvedAt: Date.now() }); S.members.push(m); changed = true; console.log('admin account created for', ph); }
    else if (!m.admin || m.status !== 'approved') { m.admin = true; m.status = 'approved'; m.delReq = null; changed = true; console.log('made admin:', ph); }
  });
  if (changed) save();
})();
(function mandalsToConstituencies() {
  if (S.acDone) return;
  const ACS = JSON.parse(fs.readFileSync(path.join(__dirname, 'acs.json'), 'utf8'));
  const MAP = { 'Anantapur': 'Anantapur Urban', 'Anantapuramu': 'Anantapur Urban', 'Kalyandurgam': 'Kalyandurg', 'Kalyandurg': 'Kalyandurg', 'Tadipatri': 'Tadipatri', 'Singanamala': 'Singanamala', 'Narpala': 'Singanamala', 'Bukkarayasamudram': 'Singanamala', 'Garladinne': 'Singanamala', 'Putlur': 'Singanamala', 'Yellanur': 'Singanamala', 'Uravakonda': 'Uravakonda', 'Vajrakarur': 'Uravakonda', 'Vidapanakal': 'Uravakonda', 'Beluguppa': 'Uravakonda', 'Kudair': 'Uravakonda', 'Gooty': 'Guntakal', 'Pamidi': 'Guntakal', 'Guntakal': 'Guntakal', 'Raptadu': 'Raptadu', 'Chennekothapalli': 'Raptadu', 'Kanaganapalli': 'Raptadu', 'Ramagiri': 'Raptadu', 'Atmakur': 'Raptadu', 'Rayadurgam': 'Rayadurg', 'Rayadurg': 'Rayadurg', 'Kanekal': 'Rayadurg', 'Gummagatta': 'Rayadurg', 'Bommanahal': 'Rayadurg', 'Dharmavaram': 'Dharmavaram', 'Hindupur': 'Hindupur', 'Penukonda': 'Penukonda', 'Madakasira': 'Madakasira', 'Bukkapatnam': 'Puttaparthi', 'O.D. Cheruvu': 'Puttaparthi', 'Puttaparthi': 'Puttaparthi', 'Kadiri': 'Kadiri' };
  const all = Object.values(ACS).flat();
  S.members.forEach(m => {
    if (m.admin || !m.area) return;
    const a = m.area.trim(), inDist = (ACS[m.district] || []).find(x => x.toLowerCase() === a.toLowerCase());
    const ac = inDist || (m.district === 'Anantapuramu' && MAP[a]) || (MAP[a] && all.includes(MAP[a]) && m.district === 'Anantapuramu' ? MAP[a] : '');
    if (ac !== a) { m.oldMandal = a; m.area = ac || ''; }
  });
  S.acDone = true; save(); console.log('mandals converted to constituencies');
})();
(function renumber() {
  if (S.midV2) return;
  const ok = m => !m.admin && m.status === 'approved';
  const old = m => parseInt(m.mid) || 1e9;
  const first = S.members.find(m => m.phone === '8886688864');
  const anant = S.members.filter(m => ok(m) && m !== first && m.district === 'Anantapuramu').sort((a, b) => old(a) - old(b) || (a.approvedAt || 0) - (b.approvedAt || 0));
  const rest = S.members.filter(m => ok(m) && m !== first && m.district !== 'Anantapuramu').sort((a, b) => (a.approvedAt || 0) - (b.approvedAt || 0) || old(a) - old(b));
  let n = 0;
  [first, ...anant, ...rest].filter(m => m && ok(m)).forEach(m => { m.oldMid = m.mid; m.mid = '2027' + String(++n).padStart(3, '0'); });
  S.members.filter(m => !m.admin && m.status !== 'approved' && m.mid && !/^2027\d{3,}$/.test(m.mid)).forEach(m => { m.oldMid = m.mid; m.mid = ''; });
  S.midV2 = true; save(); console.log('renumbered', n, 'members from APBJA2027001');
})();
function escalationCheck() {
  let changed = false;
  S.members.filter(m => escalated(m) && !m.escalatedAt).forEach(m => {
    m.escalatedAt = Date.now(); changed = true;
    const p = presOf(m.district), admins = S.members.filter(x => x.admin).map(x => x.id);
    S.msgs.push({ id: 'n' + Date.now() + crypto.randomBytes(2).toString('hex'), kind: 'notice', from: admins[0], to: admins, label: 'Approval overdue',
      title: 'President did not approve: ' + m.name,
      body: p ? `${m.district} President ${p.name || p.phone} has not approved ${m.name} (${m.phone}) for 6 hours. Open Approvals to approve, decline or send it back to the President.`
              : `${m.district} has no President, so ${m.name} (${m.phone}) is waiting for your approval. Open Approvals.`, ts: Date.now(), read: [] });
  });
  if (changed) save();
}
setInterval(escalationCheck, 5 * 60 * 1000); setTimeout(escalationCheck, 5000);

/* ---------- rules (same as the app) ---------- */
const Mb = id => S.members.find(m => m.id === id);
const approved = () => S.members.filter(m => m.status === 'approved');
const presOf = d => approved().find(m => m.district === d && m.post === 'President');
const isPres = m => m.post === 'President';
const isLead = m => m.post === 'President' || m.post === 'Secretary'; // Secretary has the same powers as the President
const isLeader = v => v.admin || !!v.head || isLead(v);
const scope = v => v.admin ? DISTRICTS : [...new Set([...(v.head ? v.head.districts : []), ...(isLead(v) ? [v.district] : [])])];
const rank = m => m.post === 'Member' ? 99999 : (() => { const i = dPosts().findIndex(q => q[0] === m.post); return (i < 0 ? 900 : i) * 100 + (m.no || 0); })();
const canManage = (v, m) => v.admin || (isLead(v) && v.district === m.district && m.id !== v.id && !m.admin && !isPres(m));
const canApproveRemoval = (v, m) => v.admin || (!!v.head && v.head.districts.includes(m.district) && !(m.delReq && m.delReq.by === v.id));
const ESCALATE_MS = 6 * 3600 * 1000; // President has 6 hours, then it goes to the admin
const waitedSince = m => m.sentBackAt || m.registeredAt || 0;
const escalated = m => m.status === 'pending' && (!presOf(m.district) || Date.now() - waitedSince(m) > ESCALATE_MS);
const canApprove = (v, m) => v.admin || (isLead(v) && v.district === m.district);
function leaders(v) {
  if (v.admin) return [];
  const out = new Map();
  approved().filter(x => x.admin && x.id !== v.id).forEach(x => out.set(x.id, x));
  approved().filter(x => x.head && x.head.districts.includes(v.district) && x.id !== v.id).forEach(x => out.set(x.id, x));
  const p = presOf(v.district); if (p && p.id !== v.id) out.set(p.id, p);
  if (!isPres(v)) approved().filter(x => x.district === v.district && x.post !== 'Member' && !isPres(x) && x.id !== v.id && rank(x) < rank(v)).forEach(x => out.set(x.id, x));
  return [...out.values()];
}
const sendPool = v => approved().filter(m => m.id !== v.id && (v.admin || scope(v).includes(m.district)));
function dmPeople(v) {
  if (v.admin) return approved().filter(m => m.id !== v.id);
  const set = new Map(leaders(v).map(m => [m.id, m]));
  sendPool(v).forEach(m => set.set(m.id, m));
  S.msgs.filter(x => x.kind === 'dm' && x.to.includes(v.id)).forEach(x => { const f = Mb(x.from); if (f) set.set(f.id, f); });
  return [...set.values()];
}
const SERIES = '2027';
const nextMid = () => SERIES + String(Math.max(0, ...S.members.filter(m => new RegExp('^' + SERIES + '\\d{3,}$').test(m.mid || '')).map(m => +m.mid.slice(4))) + 1).padStart(3, '0');
(function postsV2() { // new designation list (Dec 2026)
  if (S.postsV2) return;
  S.extraD = S.extraD || []; S.extraS = S.extraS || [];
  S.members.forEach(m => {
    if (m.post === 'General Secretary') { m.post = 'Secretary'; m.no = 0; }
    else if (m.post === 'Publicity Secretary') { m.post = 'Media Secretary'; m.no = 0; }
    else if (m.post === 'Honorary President') { m.no = 1; if (!S.extraD.includes('Honorary President')) S.extraD.push('Honorary President'); }
    if (m.state) {
      if (m.state.p === 'Publicity Secretary') m.state = { p: 'Media Secretary', no: 0 };
      else if (m.state.p === 'Joint Secretary') m.state = { p: 'Secretary', no: m.state.no || 1 };
      else if (m.state.p === 'Honorary President') { m.state = { p: 'Honorary President', no: 1 }; if (!S.extraS.includes('Honorary President')) S.extraS.push('Honorary President'); }
    }
  });
  S.postsV2 = true; save(); console.log('designations updated');
})();
(function tagChannels() {
  if (S.chDone) return; const L = S.channels || CHANNELS, map = new Map(L.map(c => [chKey(c), c]));
  S.members.forEach(m => { const c = map.get(chKey(m.org)); if (c) { m.org = c; m.media = 'satellite'; } });
  S.chDone = true; save();
})();
// Admins who are real journalists (have a name) get a normal membership number in the same series
const adminMids = () => { let n = 0; S.members.filter(m => m.admin && m.name && !/^apbja admin$/i.test(m.name) && !new RegExp('^' + SERIES + '\\d{3,}$').test(m.mid || '')).forEach(m => { m.oldMid = m.mid; m.mid = nextMid(); n++; }); if (n) { save(); console.log('numbered', n, 'admin(s)'); } };
adminMids();
(function importLists() {
  S.imported = S.imported || {};
  const name = 'import1';
  if (S.imported[name] || !process.env.SEED_KEY) return;
  let rows = [];
  try {
    const b = Buffer.from(fs.readFileSync(path.join(__dirname, name + '.enc'), 'utf8'), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.SEED_KEY, 'hex'), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28));
    rows = JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString());
  } catch (e) { console.error('import read failed', e.message); return; }
  let added = 0, skipped = 0;
  rows.forEach(r => {
    const ex = r.p && S.members.find(m => m.phone === r.p);
    if (ex) { if (ex.admin && !ex.name) Object.assign(ex, { name: r.n, org: r.c, address: r.ad }); skipped++; return; }
    S.members.push(blank({ id: 'm' + (S.seq++), phone: r.p, name: r.n, org: r.c, district: r.d, area: r.a, address: r.ad, note: r.note || '', status: 'approved', mid: nextMid(), approvedAt: Date.now(), approvedBy: 'import' }));
    added++;
  });
  S.imported[name] = Date.now(); save(); console.log('imported', added, 'members, skipped', skipped);
})();
(function removeApwjf() { // APWJF-only people are not APBJA members: hide them (status removed, can be restored)
  S.imported = S.imported || {};
  if (S.imported.remove1 || !process.env.SEED_KEY) return;
  let rows = [];
  try {
    const b = Buffer.from(fs.readFileSync(path.join(__dirname, 'remove1.enc'), 'utf8'), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.SEED_KEY, 'hex'), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28));
    rows = JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString());
  } catch (e) { console.error('remove list read failed', e.message); return; }
  let n = 0;
  rows.forEach(r => {
    const m = S.members.find(x => !x.admin && x.status !== 'removed' && x.approvedBy === 'import' && (r.p ? x.phone === r.p : (x.name === r.n && x.org === r.c && x.district === r.d)));
    if (m && !m.paid && !isLead(m)) { m.status = 'removed'; m.removed = { by: 'import', approvedBy: 'import', at: Date.now(), reason: 'Not in the APBJA list (APWJF list only)' }; n++; }
  });
  S.imported.remove1 = Date.now(); save(); console.log('removed', n, 'APWJF-only members');
})();
(function importCommittee() { // NTR district committee (Dec 2026)
  S.imported = S.imported || {};
  if (S.imported.import2 || !process.env.SEED_KEY) return;
  let rows = [];
  try {
    const b = Buffer.from(fs.readFileSync(path.join(__dirname, 'import2.enc'), 'utf8'), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.SEED_KEY, 'hex'), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28));
    rows = JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString());
  } catch (e) { console.error('committee read failed', e.message); return; }
  let added = 0;
  rows.forEach(r => {
    let m = r.p && S.members.find(x => x.phone === r.p && x.status !== 'removed');
    if (m && (m.admin || m.district !== r.d)) return;
    if (!m) { m = blank({ id: 'm' + (S.seq++), phone: r.p, name: r.n, org: r.c, media: r.media, district: r.d, area: '', address: r.d, status: 'approved', mid: nextMid(), approvedAt: Date.now(), approvedBy: 'import' }); S.members.push(m); added++; }
    if (r.post === 'President') { if (!presOf(r.d)) setPresident(r.d, m); return; }
    const one = (dPosts().find(q => q[0] === r.post) || [0, 0])[1] === 1;
    if (!dPosts().some(q => q[0] === r.post)) return;
    if (one) { if (S.members.some(x => x.district === r.d && x.post === r.post && x.status === 'approved')) return; m.post = r.post; m.no = 0; }
    else { m.post = r.post; m.no = 1 + Math.max(0, ...S.members.filter(x => x.district === r.d && x.post === r.post && x !== m).map(x => x.no || 0)); }
  });
  S.imported.import2 = Date.now(); save(); console.log('NTR committee: added', added);
})();
(function importSathyaSai() { // Sri Sathya Sai district list (Dec 2026): add new people, move existing ones to this district
  S.imported = S.imported || {};
  if (S.imported.import3 || !process.env.SEED_KEY) return;
  let rows = [];
  try {
    const b = Buffer.from(fs.readFileSync(path.join(__dirname, 'import3.enc'), 'utf8'), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.SEED_KEY, 'hex'), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28));
    rows = JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString());
  } catch (e) { console.error('sathya sai read failed', e.message); return; }
  let added = 0, moved = 0, posts = [];
  rows.forEach(r => {
    const m = r.p && S.members.find(x => x.phone === r.p && x.status !== 'removed');
    if (m) {
      if (m.admin) return;
      if (m.district !== r.d) {
        if (isPres(m)) return; // never move a district President automatically
        if (m.post !== 'Member') { posts.push(m.name + ' (' + m.post + ')'); m.post = 'Member'; m.no = 0; }
        m.district = r.d; moved++;
      }
      if (r.a) m.area = r.a; if (!m.note && r.note) m.note = r.note;
      return;
    }
    S.members.push(blank({ id: 'm' + (S.seq++), phone: r.p, name: r.n, org: r.c, media: r.media, district: r.d, area: r.a, address: r.ad, note: r.note || '', status: 'approved', mid: nextMid(), approvedAt: Date.now(), approvedBy: 'import' }));
    added++;
  });
  S.imported.import3 = Date.now(); save(); console.log('Sathya Sai: added', added, 'moved', moved, posts.length ? 'posts cleared: ' + posts.join(', ') : '');
})();
(function removePrint() { // print-media people taken off the list (Surya newspaper, Sri Sathya Sai)
  S.imported = S.imported || {};
  if (S.imported.remove2 || !process.env.SEED_KEY) return;
  let rows = [];
  try {
    const b = Buffer.from(fs.readFileSync(path.join(__dirname, 'remove2.enc'), 'utf8'), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.SEED_KEY, 'hex'), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28));
    rows = JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString());
  } catch (e) { console.error('remove2 read failed', e.message); return; }
  let n = 0;
  rows.forEach(r => { const m = S.members.find(x => x.phone === r.p && !x.admin && x.status !== 'removed'); if (m && !isLead(m)) { m.status = 'removed'; m.post = 'Member'; m.no = 0; m.removed = { by: 'admin', approvedBy: 'admin', at: Date.now(), reason: 'Print media, not broadcast' }; n++; } });
  S.imported.remove2 = Date.now(); save(); console.log('removed', n, 'print-media members');
})();
(function importVizag() { // Visakhapatnam district: committee + member list (Dec 2026)
  S.imported = S.imported || {};
  if (S.imported.import4 || !process.env.SEED_KEY) return;
  let rows = [];
  try {
    const b = Buffer.from(fs.readFileSync(path.join(__dirname, 'import4.enc'), 'utf8'), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.SEED_KEY, 'hex'), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28));
    rows = JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString());
  } catch (e) { console.error('vizag read failed', e.message); return; }
  let added = 0, moved = 0, existing = 0, posts = 0; const skipped = [];
  S.extraD = S.extraD || [];
  ['Deputy Secretary', 'Organising Secretary'].forEach(p => { if (!dPosts().some(q => q[0] === p)) S.extraD.push(p); });
  rows.forEach(r => {
    const same = [r.p, r.alt].filter(Boolean).map(p => S.members.find(x => x.phone === p)).filter(Boolean);
    let m = same.find(x => x.status !== 'removed') || same[0];
    if (m) {
      if (m.admin || (m.district !== r.d && isPres(m))) { skipped.push(r.n); return; } // never change an admin or move another district's President
      if (m.status === 'removed' && !(m.removed && m.removed.by === 'import')) { skipped.push(r.n); return; } // removed by a person: leave it
      if (m.district !== r.d) { m.district = r.d; m.area = ''; m.post = 'Member'; m.no = 0; moved++; } else existing++;
      if (m.status !== 'approved') { m.status = 'approved'; delete m.removed; m.approvedAt = Date.now(); m.approvedBy = 'import'; if (!m.mid) m.mid = nextMid(); }
      if (!m.name) m.name = r.n; if (!m.org) { m.org = r.c; m.media = r.media; } if (!m.note && r.note) m.note = r.note;
    } else {
      m = blank({ id: 'm' + (S.seq++), phone: r.p, name: r.n, org: r.c, media: r.media, district: r.d, area: '', address: r.ad, note: r.note || '', status: 'approved', mid: nextMid(), approvedAt: Date.now(), approvedBy: 'import' });
      S.members.push(m); added++;
    }
    if (!r.post || m.post !== 'Member') return; // keep a designation already given in the app
    const def = dPosts().find(q => q[0] === r.post); if (!def) return;
    const holders = S.members.filter(x => x !== m && x.district === r.d && x.post === r.post && x.status === 'approved');
    if (def[1] === 1) { if (holders.length) { skipped.push(r.n + ' as ' + r.post); return; } m.post = r.post; m.no = 0; }
    else { m.post = r.post; m.no = 1 + Math.max(0, ...holders.map(x => x.no || 0)); }
    posts++;
  });
  S.imported.import4 = Date.now(); save(); console.log('Vizag: added', added, 'moved', moved, 'already there', existing, 'designations', posts, 'skipped', skipped.length ? skipped.join(', ') : 0);
})();
adminMids();
function setPresident(d, m) { const old = presOf(d); if (old && old.id !== m.id) { old.post = 'Member'; old.no = 0; } m.district = d; m.post = 'President'; m.no = 0; m.status = 'approved'; if (!m.mid) m.mid = nextMid(); if (!m.approvedAt) m.approvedAt = Date.now(); }
function givePost(m, key) {
  if (key === 'Member') { m.post = 'Member'; m.no = 0; return; }
  if (key === 'President') { setPresident(m.district, m); return; }
  const [p, no] = String(key).split('|'); if (p === 'President' || !postOk(dPosts, p, +no || 0)) throw new Error('Unknown designation');
  const t = approved().find(x => x.district === m.district && x.post === p && x.no === (+no || 0) && x.id !== m.id); if (t) { t.post = 'Member'; t.no = 0; }
  m.post = p; m.no = +no || 0;
}

/* what one member may see */
const PUBLIC = m => ({ ...m });
const SLIM = m => ({ paid:null, state:m.state||null, conv:m.conv||null, id:m.id, name:m.name, phone:m.phone, org:m.org, job:m.job, district:m.district, area:m.area, photo:m.photo, post:m.post, no:m.no, status:m.status, admin:m.admin, head:m.head, mid:m.mid, approvedAt:m.approvedAt, approvedBy:m.approvedBy, address:'', note:'' });
const OFFICE = m => ({ ...SLIM(m), address: m.address });
const isOffice = m => m.post !== 'Member' || !!m.head || !!m.state || !!m.conv || m.admin;
function view(v) {
  const vis = new Map();
  const pub = m => { const o = PUBLIC(m); if (!v.admin && m.id !== v.id) delete o.kyc; return o; };
  const put = (m, full) => { if (m && (!vis.has(m.id) || full)) vis.set(m.id, full ? pub(m) : isOffice(m) ? OFFICE(m) : SLIM(m)); };
  if (v.admin) S.members.forEach(m => put(m, true));
  else {
    const sc = scope(v);
    if (sc.length) S.members.filter(m => sc.includes(m.district)).forEach(m => put(m, true));
    leaders(v).forEach(m => put(m));
  }
  // Strict: a member sees only their OWN district's committee, plus the state committee,
  // the admin and the Heads / In-charges who cover their district. Never another district's members or committee.
  const sc = scope(v);
  approved().filter(m => m.admin || m.state || m.conv
    || (m.head && (v.admin || m.head.districts.includes(v.district)))
    || (isOffice(m) && (v.admin || m.district === v.district || sc.includes(m.district)))).forEach(m => put(m));
  const msgs = S.msgs.filter(x => x.from === v.id || x.to.includes(v.id)).map(x => x.kind === 'notice' && x.from !== v.id ? { ...x, to: [v.id], read: x.read.includes(v.id) ? [v.id] : [] } : x);
  msgs.forEach(x => { put(Mb(x.from)); x.to.forEach(id => { if (x.kind === 'dm') put(Mb(id)); }); });
  const ab = Mb(v.approvedBy); if (ab) put(ab);
  put(v, true);
  const posts = v.status === 'approved' ? (S.posts || []).slice(-60).reverse().map(x => { const a = Mb(x.by); if (a) put(a); return x; }) : [];
  const dues = (S.dues || []).filter(d => v.admin || dueFor(d, v));
  return { me: v.id, members: [...vis.values()], msgs, posts, dues, dposts: dPosts(), sposts: sPosts(), cposts: CPOSTS, editLock: !!S.editLock, allowShots: !!S.allowShots, channels: S.channels || CHANNELS };
}

/* ---------- actions ---------- */
const clean = (s, n = 200) => String(s ?? '').trim().slice(0, n);
const phoneOk = p => /^\d{10}$/.test(p);
function savePhoto(m, data) {
  const b64 = String(data || '').replace(/^data:image\/\w+;base64,/, ''); if (!b64) return;
  const buf = Buffer.from(b64, 'base64'); if (buf.length > 600000) throw new Error('Photo too large');
  const key = crypto.randomBytes(6).toString('hex');
  if (m.photo) { const old = m.photo.match(/\/p\/([\w-]+\.jpg)/); if (old) fs.rm(path.join(PHOTOS, old[1]), () => {}); }
  const file = m.id + '-' + key + '.jpg'; fs.writeFileSync(path.join(PHOTOS, file), buf); m.photo = '/p/' + file;
}
function act(sess, a) {
  const v = Mb(sess.member);
  const need = c => { if (!c) throw new Error('Not allowed'); };
  const tgt = () => { const m = Mb(a.id); if (!m) throw new Error('Member not found'); return m; };
  switch (a.type) {
    case 'register': {
      const vals = { name: clean(a.name, 80), org: clean(a.org, 80), job: clean(a.job, 40), area: clean(a.area, 80), address: clean(a.address, 300), ...extra(a) };
      if (!vals.name) throw new Error('Name is needed');
      if (v) { if (S.editLock && !v.admin && v.name) throw new Error('Editing is turned off by the admin'); Object.assign(v, vals); if (!v.district && DISTRICTS.includes(a.district)) v.district = a.district; if (a.photo) savePhoto(v, a.photo); return; }
      if (!DISTRICTS.includes(a.district)) throw new Error('Choose a district');
      if (S.members.some(m => m.phone === sess.phone)) throw new Error('This number is already registered');
      const m = blank({ id: 'm' + (S.seq++), phone: sess.phone, district: a.district, status: 'pending', registeredAt: Date.now(), ...vals });
      if (a.photo) savePhoto(m, a.photo);
      S.members.push(m); sess.member = m.id; return;
    }
  }
  need(v);
  switch (a.type) {
    case 'profile': if (S.editLock && !v.admin && v.name) throw new Error('Editing is turned off by the admin'); Object.assign(v, { name: clean(a.name, 80) || v.name, org: clean(a.org, 80), job: clean(a.job, 40), area: clean(a.area, 80), address: clean(a.address, 300) }, extra(a)); if (v.admin) adminMids(); if (a.dob === '') delete v.dob; if (a.blood === '') delete v.blood; return;
    case 'photo': if (S.editLock && !v.admin && v.photo) throw new Error('Editing is turned off by the admin'); savePhoto(v, a.photo); return;
    case 'read': S.msgs.forEach(x => { if ((a.ids || []).includes(x.id) && x.to.includes(v.id) && !x.read.includes(v.id)) x.read.push(v.id); }); return;
  }
  need(v.status === 'approved');
  switch (a.type) {
    case 'approve': { // step 1: district President; step 2 (final): admin
      const m = tgt();
      if (m.status === 'pending' && isLead(v) && !v.admin && v.district === m.district) { m.status = 'pending_admin'; m.presApprovedBy = v.id; m.presApprovedAt = Date.now(); return; }
      need(v.admin && (m.status === 'pending_admin' || escalated(m)));
      m.status = 'approved'; m.mid = m.mid || nextMid(); m.approvedAt = Date.now(); m.approvedBy = v.id; m.post = 'Member'; m.no = 0; return;
    }
    case 'reject': { const m = tgt(); need((m.status === 'pending' && (v.admin ? escalated(m) : canApprove(v, m))) || (m.status === 'pending_admin' && v.admin)); m.status = 'rejected'; m.rejectedBy = v.id; return; }
    case 'post': { const m = tgt(); need(canManage(v, m)); if (a.key === 'President') need(v.admin); givePost(m, a.key); return; }
    case 'setpres': {
      need(v.admin); const p = clean(a.phone, 10); if (!phoneOk(p)) throw new Error('Enter a 10-digit mobile number'); if (!DISTRICTS.includes(a.district)) throw new Error('Unknown district');
      let m = S.members.find(x => x.phone === p);
      if (m && m.admin) throw new Error('That is the admin number');
      if (!m) { m = blank({ id: 'm' + (S.seq++), phone: p, district: a.district, note: 'New President — will add details at first login', approvedAt: Date.now(), approvedBy: v.id }); S.members.push(m); }
      setPresident(a.district, m); return;
    }
    case 'editm': {
      need(v.admin); const m = tgt(); const p = clean(a.phone, 10);
      if (p && !phoneOk(p)) throw new Error('Mobile must be 10 digits');
      const dup = p && S.members.find(x => x.phone === p && x.id !== m.id); if (dup) throw new Error('Number already used by ' + dup.name);
      if (!DISTRICTS.includes(a.district)) throw new Error('Unknown district');
      if (m.district !== a.district && m.post !== 'Member') { m.post = 'Member'; m.no = 0; }
      Object.assign(m, { name: clean(a.name, 80), phone: p, org: clean(a.org, 80), district: a.district, area: clean(a.area, 80) }, extra(a));
      if (p && /mobile/i.test(m.note)) m.note = ''; return;
    }
    case 'head': { need(v.admin); const m = tgt(); const ds = (a.districts || []).filter(d => DISTRICTS.includes(d)); if (!ds.length) throw new Error('Choose at least one district'); m.head = { title: clean(a.title, 60) || 'Head', districts: ds };
      if (a.unique) S.members.forEach(x => { if (x.id !== m.id && x.head && x.head.title === m.head.title) x.head = null; }); return; }
    case 'channels': { need(v.admin); const list = [...new Set(String(a.list || '').split('\n').map(x => clean(x, 60)).filter(Boolean))]; if (list.length < 1) throw new Error('Add at least one channel'); S.channels = list; return; }
    case 'convpost': { // admin only, any member from any district
      need(v.admin); const m = tgt(); need(!m.admin && m.status === 'approved');
      if (a.key === 'none') { m.conv = null; return; }
      const [p, no] = String(a.key).split('|'); if (!postOk(() => CPOSTS, p, +no || 0)) throw new Error('Unknown post');
      S.members.forEach(x => { if (x.id !== m.id && x.conv && x.conv.p === p && x.conv.no === (+no || 0)) x.conv = null; });
      m.conv = { p, no: +no || 0 }; return;
    }
    case 'convend': { need(v.admin); S.members.forEach(m => { m.conv = null; }); return; } // state committee formed: dissolve convening committee
    case 'extraposts': { // admin adds or removes extra designations
      need(v.admin); const lvl = a.level === 'state' ? 'state' : 'district', base = (lvl === 'state' ? SPOSTS : DPOSTS).map(q => q[0].toLowerCase());
      const list = [...new Set(String(a.list || '').split('\n').map(x => clean(x, 40)).filter(x => x && !base.includes(x.toLowerCase()) && x !== 'Member'))];
      const old = lvl === 'state' ? S.extraS || [] : S.extraD || [];
      const gone = old.filter(x => !list.includes(x)), used = gone.find(x => S.members.some(m => lvl === 'state' ? m.state && m.state.p === x : m.post === x));
      if (used) throw new Error('"' + used + '" is still given to someone. Change their designation first.');
      if (lvl === 'state') S.extraS = list; else S.extraD = list; return;
    }
    case 'shots': need(v.admin); S.allowShots = !!a.on; return;
    case 'lockedit': need(v.admin); S.editLock = !!a.on; return;
    case 'addmember': { // President / General Secretary (own district) or admin adds a member directly
      need(v.admin || isLead(v));
      const p = clean(a.phone, 10); if (!phoneOk(p)) throw new Error('Enter a 10-digit mobile number');
      const dup = S.members.find(x => x.phone === p); if (dup) throw new Error('This number is already in the list: ' + (dup.name || dup.phone));
      const d = v.admin ? a.district : v.district; if (!DISTRICTS.includes(d)) throw new Error('Choose a district');
      const vals = { name: clean(a.name, 80), org: clean(a.org, 80), job: clean(a.job, 40), area: clean(a.area, 80), address: clean(a.address, 300), ...extra(a) };
      if (!vals.name) throw new Error('Name is needed');
      const m = blank({ id: 'm' + (S.seq++), phone: p, district: d, registeredAt: Date.now(), addedBy: v.id, ...vals });
      if (v.admin) Object.assign(m, { status: 'approved', mid: nextMid(), approvedAt: Date.now(), approvedBy: v.id });
      else Object.assign(m, { status: 'pending_admin', presApprovedBy: v.id, presApprovedAt: Date.now() });
      if (a.photo) savePhoto(m, a.photo);
      S.members.push(m); return;
    }
    case 'sendback': { // admin sends an overdue signup back to the district President
      need(v.admin); const m = tgt(); need(m.status === 'pending' && escalated(m));
      const p = presOf(m.district); if (!p) throw new Error('This district has no President yet. Set one first, or approve it yourself.');
      m.sentBackAt = Date.now(); m.sentBackCount = (m.sentBackCount || 0) + 1; m.escalatedAt = null;
      S.msgs.push({ id: 'n' + Date.now() + crypto.randomBytes(2).toString('hex'), kind: 'notice', from: v.id, to: [p.id], label: 'Approval reminder',
        title: 'Please review: ' + m.name, body: `The admin sent ${m.name}'s membership application (${m.phone}, ${m.district}) back to you. Please approve or reject it from My team within 6 hours.`, ts: Date.now(), read: [] });
      return;
    }
    case 'pay': { // TEST payment: no money is collected yet. Replace with a real gateway (e.g. Razorpay) before launch.
      need(v.status === 'approved' && !paidNow(v));
      recordPayment(v, { amount: FEE, at: Date.now(), ref: 'TEST-' + crypto.randomBytes(4).toString('hex').toUpperCase(), mode: 'test' }); return;
    }
    case 'markpaid': { // admin records a fee paid by cash/UPI outside the app
      need(v.admin); const m = tgt(); need(m.status === 'approved');
      if (a.undo) { if (paidNow(m)) { m.payments = (m.payments || [m.paid]).filter(p => p !== m.paid && p.ref !== m.paid.ref); m.paid = m.payments[m.payments.length - 1] || null; } return; }
      need(!paidNow(m)); recordPayment(m, { amount: FEE, at: Date.now(), ref: 'CASH-' + crypto.randomBytes(3).toString('hex').toUpperCase(), mode: 'cash', by: v.id }); return;
    }
    case 'kyc': { // Aadhaar, PAN, email and nominee. Allowed even when profile editing is locked.
      const m = a.id && v.admin ? tgt() : v; const k = {};
      k.email = clean(a.email, 120).toLowerCase(); if (k.email && !emailOk(k.email)) throw new Error('Email address looks wrong');
      k.aadhaar = String(a.aadhaar || '').replace(/\D/g, ''); if (k.aadhaar && !aadhaarOk(k.aadhaar)) throw new Error('Aadhaar number is not valid. Check the 12 digits.');
      k.pan = String(a.pan || '').toUpperCase().replace(/\s/g, ''); if (k.pan && !panOk(k.pan)) throw new Error('PAN looks wrong. It should be like ABCDE1234F.');
      k.nomName = clean(a.nomName, 80); k.nomRel = clean(a.nomRel, 30);
      k.nomPhone = String(a.nomPhone || '').replace(/\D/g, ''); if (k.nomPhone && !phoneOk(k.nomPhone)) throw new Error("Nominee's mobile must be 10 digits");
      k.nomDob = dobOk(a.nomDob) ? a.nomDob : '';
      m.kyc = { ...k, at: Date.now(), by: v.id }; return;
    }
    case 'duenew': { // admin asks members to pay (e.g. insurance)
      need(v.admin); const title = clean(a.title, 80), amount = Math.round(+a.amount);
      if (!title) throw new Error('Give the payment a name'); if (!(amount >= 1 && amount <= 100000)) throw new Error('Enter an amount between 1 and 1,00,000');
      const districts = (Array.isArray(a.districts) ? a.districts : []).filter(d => DISTRICTS.includes(d));
      const d = { id: 'd' + Date.now().toString(36), title, amount, note: clean(a.note, 600), due: /^\d{4}-\d{2}-\d{2}$/.test(a.due || '') ? a.due : '', districts, needKyc: !!a.needKyc, at: Date.now(), by: v.id, closed: false };
      S.dues = S.dues || []; S.dues.push(d);
      const to = approved().filter(m => dueFor(d, m)).map(m => m.id);
      if (to.length) S.msgs.push({ id: 'n' + Date.now() + crypto.randomBytes(2).toString('hex'), kind: 'notice', from: v.id, to, label: 'Payment request', title: 'Payment request: ' + title,
        body: `Please pay Rs ${amount} for "${title}"${d.due ? ' by ' + d.due.split('-').reverse().join('-') : ''}.${d.needKyc ? ' Before paying, fill in your Aadhaar, PAN, email and nominee details.' : ''}${d.note ? '\n\n' + d.note : ''}\n\nOpen the app Home screen and tap the payment request to pay.`, ts: Date.now(), read: [] });
      return;
    }
    case 'dueclose': { need(v.admin); const d = (S.dues || []).find(x => x.id === a.due); need(d); d.closed = !!a.closed; return; }
    case 'duedel': { need(v.admin); const d = (S.dues || []).find(x => x.id === a.due); need(d);
      if (S.members.some(m => m.dues && m.dues[d.id])) throw new Error('Some members have already paid. Close it instead.');
      S.dues = S.dues.filter(x => x !== d); return; }
    case 'duepay': { // TEST payment, like the membership fee
      const d = (S.dues || []).find(x => x.id === a.due); need(d && !d.closed && dueFor(d, v) && !(v.dues && v.dues[d.id]));
      if (d.needKyc && !kycDone(v)) throw new Error('Please fill in your Aadhaar, PAN, email and nominee details first');
      v.dues = v.dues || {}; v.dues[d.id] = { amount: d.amount, at: Date.now(), ref: 'TEST-' + crypto.randomBytes(4).toString('hex').toUpperCase(), mode: 'test' }; return;
    }
    case 'duemark': { // admin records a payment made by cash / UPI outside the app
      need(v.admin); const m = tgt(), d = (S.dues || []).find(x => x.id === a.due); need(d && dueFor(d, m));
      m.dues = m.dues || {};
      if (a.undo) { delete m.dues[d.id]; return; }
      need(!m.dues[d.id]); m.dues[d.id] = { amount: d.amount, at: Date.now(), ref: 'CASH-' + crypto.randomBytes(3).toString('hex').toUpperCase(), mode: 'cash', by: v.id }; return;
    }
    case 'rmhead': { need(v.admin); tgt().head = null; return; }
    case 'statepost': { // State committee: admin only, any member from any district
      need(v.admin); const m = tgt(); need(!m.admin && m.status === 'approved');
      if (a.key === 'none') { m.state = null; return; }
      const [p, no] = String(a.key).split('|'); if (!postOk(sPosts, p, +no || 0)) throw new Error('Unknown post');
      S.members.forEach(x => { if (x.id !== m.id && x.state && x.state.p === p && x.state.no === (+no || 0)) x.state = null; });
      m.state = { p, no: +no || 0 }; return;
    }
    case 'memberphoto': { const m = tgt(); need(canManage(v, m)); savePhoto(m, a.photo); return; }
    case 'delreq': { // President asks; an In-charge of that district (or admin) must approve
      const m = tgt(); need(isLead(v) && v.district === m.district && m.id !== v.id && !isPres(m) && m.status === 'approved');
      m.delReq = { by: v.id, at: Date.now(), reason: clean(a.reason, 200) }; return;
    }
    case 'delcancel': { const m = tgt(); need(m.delReq && (m.delReq.by === v.id || v.admin)); m.delReq = null; return; }
    case 'delok': case 'remove': {
      const m = tgt(); need(!m.admin && m.id !== v.id);
      if (a.type === 'remove') need(v.admin); else need(m.delReq && canApproveRemoval(v, m));
      const by = m.delReq ? m.delReq.by : v.id;
      m.status = 'removed'; m.removed = { by, approvedBy: v.id, at: Date.now(), reason: m.delReq ? m.delReq.reason : clean(a.reason, 200) };
      m.delReq = null; m.post = 'Member'; m.no = 0; m.head = null; m.state = null; m.conv = null;
      for (const [k, s2] of Object.entries(S.sessions)) if (s2.member === m.id) delete S.sessions[k];
      return;
    }
    case 'delno': { const m = tgt(); need(m.delReq && canApproveRemoval(v, m)); m.delReq = null; return; }
    case 'send': {
      need(isLeader(v)); const pool = new Set(sendPool(v).map(m => m.id));
      const to = [...new Set(a.to || [])].filter(id => pool.has(id)); if (!to.length) throw new Error('Choose who should get it');
      const title = clean(a.title, 80), body = clean(a.body, 3000); if (!title || !body) throw new Error('Write a title and message');
      S.msgs.push({ id: 'n' + Date.now() + crypto.randomBytes(2).toString('hex'), kind: 'notice', from: v.id, to, label: clean(a.label, 200), title, body, ts: Date.now(), read: [] }); return;
    }
    case 'dm': {
      const o = Mb(a.to); need(o && dmPeople(v).some(m => m.id === o.id)); const body = clean(a.body, 3000); if (!body) throw new Error('Write a message');
      S.msgs.push({ id: 'd' + Date.now() + crypto.randomBytes(2).toString('hex'), kind: 'dm', from: v.id, to: [o.id], body, ts: Date.now(), read: [] }); return;
    }
    case 'news': { // News: admin only
      need(v.admin); const title = clean(a.title, 150), body = clean(a.body, 8000);
      if (!title) throw new Error('Write a headline');
      const media = (a.media || []).filter(u => typeof u === 'string' && /^\/m\/[\w-]+\.(jpg|png|webp|mp4|webm|mov|3gp)$/.test(u)).slice(0, 10);
      const yt = (String(a.yt || '').match(/(?:youtu\.be\/|v=|shorts\/|live\/|embed\/)([\w-]{11})/) || [])[1] || '';
      if (a.id) { const x = (S.posts || []).find(p => p.id === a.id); if (!x) throw new Error('Post not found'); Object.assign(x, { title, body, media, yt, edited: Date.now() }); return; }
      S.posts = S.posts || []; S.posts.push({ id: 'p' + Date.now() + crypto.randomBytes(2).toString('hex'), by: v.id, ts: Date.now(), title, body, media, yt }); return;
    }
    case 'delmsg': { // sender or admin deletes a notice
      const x = S.msgs.find(m => m.id === a.id && m.kind === 'notice'); if (!x) throw new Error('Notice not found');
      need(v.admin || x.from === v.id); S.msgs = S.msgs.filter(m => m !== x); return;
    }
    case 'delnews': {
      need(v.admin); const x = (S.posts || []).find(p => p.id === a.id); if (!x) throw new Error('Post not found');
      S.posts = S.posts.filter(p => p.id !== a.id);
      x.media.forEach(u => { if (!S.posts.some(p => p.media.includes(u))) fs.rm(path.join(MEDIA, path.basename(u)), () => {}); }); return;
    }
    case 'reset': { need(v.admin); const keep = S.sessions; S = seed(); S.sessions = keep; return; }
  }
  throw new Error('Unknown action');
}

/* ---------- http ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const tries = new Map(), exportsQ = new Map();
function send(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); }
function body(req) { return new Promise((ok, bad) => { let n = 0; const ch = []; req.on('data', c => { n += c.length; if (n > 1.5e6) { bad(new Error('Too large')); req.destroy(); } else ch.push(c); }); req.on('end', () => { try { ok(JSON.parse(Buffer.concat(ch).toString() || '{}')); } catch { bad(new Error('Bad request')); } }); }); }
function session(req) { const t = (req.headers.authorization || '').replace(/^Bearer /, ''); return t && S.sessions[t] ? S.sessions[t] : null; }

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') return send(res, 200, { ok: true, members: S.members.length });
    if (url.pathname === '/api/login' && req.method === 'POST') {
      const ip = req.socket.remoteAddress, now = Date.now(), t = (tries.get(ip) || []).filter(x => now - x < 600000);
      if (t.length > 30) return send(res, 429, { error: 'Too many tries. Wait 10 minutes.' });
      t.push(now); tries.set(ip, t);
      const a = await body(req), phone = clean(a.phone, 10);
      if (!phoneOk(phone)) return send(res, 400, { error: 'Enter a 10-digit mobile number' });
      if (String(a.otp) !== OTP) return send(res, 401, { error: 'Wrong OTP' });
      const m = S.members.find(x => x.phone === phone), token = crypto.randomBytes(24).toString('hex');
      S.sessions[token] = { phone, member: m ? m.id : null, at: now };
      for (const [k, s] of Object.entries(S.sessions)) if (now - s.at > 180 * 864e5) delete S.sessions[k];
      save(); return send(res, 200, { token, state: m ? view(m) : null, channels: S.channels || CHANNELS });
    }
    if (url.pathname === '/api/state') { const s = session(req); if (!s) return send(res, 401, { error: 'Please log in again' }); const m = Mb(s.member); return send(res, 200, { state: m ? view(m) : null, channels: S.channels || CHANNELS }); }
    if (url.pathname === '/api/act' && req.method === 'POST') {
      const s = session(req); if (!s) return send(res, 401, { error: 'Please log in again' });
      const a = await body(req);
      try { act(s, a); } catch (e) { return send(res, 400, { error: e.message }); }
      save(); const m = Mb(s.member); return send(res, 200, { state: m ? view(m) : null });
    }
    if (url.pathname === '/api/export' && req.method === 'POST') {
      const s = session(req); const v = s && Mb(s.member); if (!v || v.status !== 'approved' || !isLeader(v)) return send(res, 403, { error: 'Not allowed' });
      const a = await body(req), fmt = a.fmt === 'pdf' ? 'pdf' : 'xlsx', sc = scope(v);
      const ds = a.district ? [a.district].filter(d => sc.includes(d)) : sc; if (!ds.length) return send(res, 403, { error: 'Not allowed' });
      const kind = ['payments', 'all', 'due'].includes(a.kind) ? a.kind : 'members'; if (kind !== 'members' && !v.admin) return send(res, 403, { error: 'Only the admin can download this' });
      const due = kind === 'due' && (S.dues || []).find(x => x.id === a.due); if (kind === 'due' && !due) return send(res, 404, { error: 'Payment request not found' });
      const tok = crypto.randomBytes(16).toString('hex'); exportsQ.set(tok, { by: v.id, ds, fmt, kind, due: due && due.id, at: Date.now() });
      const day = new Date().toISOString().slice(0, 10);
      const name = kind === 'payments' ? 'APBJA-payments-' + day + '.' + fmt : kind === 'all' ? 'APBJA-all-districts-' + day + '.' + fmt : kind === 'due' ? 'APBJA-' + due.title.replace(/[^\w]+/g, '-') + '-' + day + '.' + fmt : (ds.length === 1 ? ds[0] : 'APBJA') + '-members.' + fmt;
      return send(res, 200, { url: '/download/list/' + tok + '/' + encodeURIComponent(name.replace(/\s+/g, '-')) });
    }
    if (url.pathname.startsWith('/download/list/')) {
      const tok = url.pathname.split('/')[3], q = exportsQ.get(tok);
      if (!q || Date.now() - q.at > 15 * 60000) { res.writeHead(410, { 'content-type': 'text/plain' }); return res.end('This download link has expired. Go back to the app and tap Download again.'); }
      const v = Mb(q.by); if (!v) { res.writeHead(403); return res.end(); }
      if (q.kind === 'all' || q.kind === 'due') {
        if (!v.admin) { res.writeHead(403); return res.end(); }
        const post = m => m.post === 'Member' ? 'Member' : m.post + (m.no ? ' ' + m.no : '');
        const dt = t => t ? new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '';
        const kc = m => { const k = m.kyc || {}; return [k.email || '', k.aadhaar ? k.aadhaar.replace(/(\d{4})(?=\d)/g, '$1 ') : '', k.pan || '', k.nomName || '', k.nomRel || '', k.nomPhone || '', k.nomDob || '']; };
        const KH = ['Email', 'Aadhaar', 'PAN', 'Nominee name', 'Nominee relation', 'Nominee mobile', 'Nominee DOB'], KW = [26, 16, 13, 24, 14, 13, 12];
        const ord = (a2, b2) => rank(a2) - rank(b2) || String(a2.mid).localeCompare(String(b2.mid)) || a2.name.localeCompare(b2.name);
        const stamp = 'Downloaded by ' + v.name + ' on ' + dt(Date.now());
        let book;
        if (q.kind === 'all') {
          const head = ['S.No', 'Membership no.', 'Name', 'Designation', 'Channel', 'Mobile', 'Assembly constituency', 'Address', 'Date of birth', 'Blood group', 'Fee ' + yearNow(), ...KH];
          const W = [6, 15, 26, 24, 20, 13, 18, 36, 12, 8, 11, ...KW];
          const per = DISTRICTS.map(d => ({ d, list: approved().filter(m => !m.admin && m.district === d).sort(ord) }));
          const rowOf = (m, i) => [i + 1, m.mid ? 'APBJA' + m.mid : '', m.name, post(m), m.org, m.phone, m.area, m.address, m.dob || '', m.blood || '', paidNow(m) ? 'Paid' : 'Not paid', ...kc(m)];
          const pend = S.members.filter(m => !m.admin && /^pending/.test(m.status)).sort((a2, b2) => a2.district.localeCompare(b2.district));
          const sumRows = per.map((x, i) => [i + 1, x.d, x.list.length, x.list.filter(paidNow).length, x.list.filter(kycDone).length]);
          const tot = sumRows.reduce((t, r) => [t[0] + r[2], t[1] + r[3], t[2] + r[4]], [0, 0, 0]);
          if (q.fmt === 'pdf') {
            const PH = ['No.', 'Mem. no.', 'Name', 'Designation', 'Channel', 'Mobile', 'Constituency', 'BG', 'Fee', 'Email', 'Aadhaar', 'PAN', 'Nominee'], PW = [22, 72, 86, 64, 62, 56, 62, 26, 32, 86, 76, 64, 74];
            book = pdfBook([{ title: 'APBJA - all districts - summary', sub: stamp + ' - ' + tot[0] + ' members', head: ['S.No', 'District', 'Members', 'Fee paid ' + yearNow(), 'ID & nominee details filled'], rows: sumRows.concat([['', 'TOTAL', ...tot]]).map(r => r.map(String)), widths: [40, 220, 120, 160, 242] },
              ...per.filter(x => x.list.length).map(x => ({ title: x.d + ' district - ' + x.list.length + ' members', sub: stamp, head: PH, widths: PW,
                rows: x.list.map((m, i) => { const r = rowOf(m, i), k = kc(m); return [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[9], r[10], k[0], k[1], k[2], k[3] ? k[3] + ' (' + k[4] + ')' : ''].map(String); }) }))]);
          } else {
            book = xlsxBook([{ name: 'Summary', title: 'APBJA - all districts - ' + tot[0] + ' members (' + stamp + ')', head: ['S.No', 'District', 'Members', 'Fee paid ' + yearNow(), 'ID & nominee details filled'], rows: sumRows.concat([[], ['', 'TOTAL', ...tot]]), widths: [6, 24, 10, 14, 24] },
              ...per.map(x => ({ name: x.d, title: 'APBJA - ' + x.d + ' district - ' + x.list.length + ' members', head, widths: W, rows: x.list.map(rowOf) })),
              ...(pend.length ? [{ name: 'Waiting approval', title: 'Applications waiting for approval - ' + pend.length, head: ['S.No', 'Name', 'Mobile', 'District', 'Assembly constituency', 'Channel', 'Applied on', 'Stage'], widths: [6, 26, 13, 18, 18, 20, 13, 22],
                rows: pend.map((m, i) => [i + 1, m.name, m.phone, m.district, m.area, m.org, dt(m.registeredAt), m.status === 'pending_admin' ? 'Waiting for admin' : 'Waiting for President']) }] : [])]);
          }
        } else {
          const d = (S.dues || []).find(x => x.id === q.due); if (!d) { res.writeHead(404); return res.end(); }
          const all = approved().filter(m => dueFor(d, m)).sort((a2, b2) => a2.district.localeCompare(b2.district) || ord(a2, b2));
          const paid = all.filter(m => m.dues && m.dues[d.id]), un = all.filter(m => !(m.dues && m.dues[d.id]));
          const mode = p => p.mode === 'cash' ? 'Cash (recorded by admin)' : p.mode === 'test' ? 'Online (TEST - no money)' : 'Online';
          const base = (m, i) => [i + 1, m.mid ? 'APBJA' + m.mid : '', m.name, post(m), m.org, m.phone, m.district, m.area, m.dob || '', ...kc(m)];
          const head = ['S.No', 'Membership no.', 'Name', 'Designation', 'Channel', 'Mobile', 'District', 'Assembly constituency', 'Date of birth', ...KH], W = [6, 15, 26, 22, 20, 13, 16, 18, 12, ...KW];
          const total = paid.reduce((t, m) => t + (m.dues[d.id].amount || 0), 0);
          const title = d.title + ' - Rs ' + d.amount + ' each';
          if (q.fmt === 'pdf') {
            const PH = ['No.', 'Mem. no.', 'Name', 'District', 'Mobile', 'Email', 'Aadhaar', 'PAN', 'Nominee', 'Paid on / Ref'], PW = [22, 72, 94, 64, 58, 92, 76, 64, 100, 140];
            const pr = (m, i, p) => { const k = kc(m); return [i + 1, m.mid ? 'APBJA' + m.mid : '', m.name, m.district, m.phone, k[0], k[1], k[2], k[3] ? k[3] + ' (' + k[4] + ')' : '', p ? dt(p.at) + ' ' + p.ref : 'NOT PAID'].map(String); };
            book = pdfBook([{ title: title + ' - PAID ' + paid.length, sub: stamp + ' - collected Rs ' + total, head: PH, widths: PW, rows: paid.map((m, i) => pr(m, i, m.dues[d.id])) },
              { title: title + ' - NOT PAID ' + un.length, sub: stamp, head: PH, widths: PW, rows: un.map((m, i) => pr(m, i, null)) }]);
          } else {
            book = xlsxBook([{ name: 'Paid', title: title + ' - paid ' + paid.length + ' - Rs ' + total + ' (' + stamp + ')', head: [...head, 'Amount (Rs)', 'Paid on', 'Reference', 'Mode'], widths: [...W, 11, 13, 20, 24],
                rows: paid.map((m, i) => { const p = m.dues[d.id]; return [...base(m, i), p.amount, dt(p.at), p.ref, mode(p)]; }).concat([[], ['', '', 'TOTAL', '', '', '', '', '', '', '', '', '', '', '', '', '', total]]) },
              { name: 'Not paid', title: title + ' - not paid ' + un.length, head, widths: W, rows: un.map(base) }]);
          }
        }
        res.writeHead(200, { 'content-type': q.fmt === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${decodeURIComponent(url.pathname.split('/')[4] || 'APBJA.' + q.fmt).replace(/[^\w.-]/g, '')}"`, 'cache-control': 'no-store' });
        return res.end(book);
      }
      if (q.kind === 'payments') { // every successful membership-fee payment, with member details
        if (!v.admin) { res.writeHead(403); return res.end(); }
        const paid = S.members.filter(m => !m.admin).flatMap(m => (m.payments && m.payments.length ? m.payments : m.paid ? [m.paid] : []).map(p => ({ ...m, paid: p }))).sort((a, b) => a.paid.at - b.paid.at);
        const post = m => m.post === 'Member' ? 'Member' : m.post + (m.no ? ' ' + m.no : '');
        const dt = t => new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
        const mode = p => p.mode === 'cash' ? 'Cash (recorded by admin)' : p.mode === 'test' ? 'Online (TEST - no money)' : 'Online';
        const head = ['S.No', 'Membership no.', 'Name', 'Designation', 'Channel', 'Mobile', 'District', 'Assembly constituency', 'Address', 'Date of birth', 'Blood group', 'Status', 'Amount (Rs)', 'Membership year', 'Valid till', 'Paid on', 'Payment reference', 'Payment mode', 'Recorded by'];
        const rows = paid.map((m, i) => [i + 1, m.mid ? 'APBJA' + m.mid : '', m.name, post(m), m.org, m.phone, m.district, m.area, m.address, m.dob || '', m.blood || '', m.status === 'approved' ? 'Active' : m.status, m.paid.amount, payYear(m.paid), '31 Dec ' + payYear(m.paid), dt(m.paid.at), m.paid.ref, mode(m.paid), m.paid.by ? (Mb(m.paid.by) || {}).name || '' : m.name]);
        const total = paid.reduce((a, m) => a + (m.paid.amount || 0), 0);
        const title = 'APBJA membership fee payments - ' + paid.length + ' payments - Rs ' + total;
        const fname = 'APBJA-payments.' + q.fmt;
        const buf = q.fmt === 'pdf' ? pdf(title, 'Downloaded by ' + v.name + ' on ' + dt(Date.now()), ['S.No', 'Membership no.', 'Name', 'District', 'Mobile', 'Amount', 'Paid on', 'Reference', 'Mode'], rows.map(r => [r[0], r[1], r[2], r[6], r[5], 'Rs ' + r[12], r[15], r[16], r[17]].map(String)), [26, 70, 130, 80, 70, 50, 110, 96, 150])
          : xlsx(title, head, rows.concat([[], ['', '', 'TOTAL', '', '', '', '', '', '', '', '', '', total]]), [6, 15, 26, 22, 18, 13, 16, 16, 36, 13, 11, 10, 12, 14, 13, 22, 20, 26, 20]);
        res.writeHead(200, { 'content-type': q.fmt === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${fname}"`, 'cache-control': 'no-store' });
        return res.end(buf);
      }
      const list = approved().filter(m => q.ds.includes(m.district) && !m.admin).sort((a, b) => a.district.localeCompare(b.district) || rank(a) - rank(b) || a.name.localeCompare(b.name));
      const post = m => m.post === 'Member' ? 'Member' : m.post + (m.no ? ' ' + m.no : '');
      const head = ['S.No', 'Membership no.', 'Name', 'Designation', 'Channel', 'Mobile', 'District', 'Assembly constituency', 'Address', 'DOB', 'Blood', 'Fee'];
      const rows = list.map((m, i) => [i + 1, m.mid ? 'APBJA' + m.mid : '', m.name, post(m) + (m.head ? ' / ' + m.head.title : ''), m.org, m.phone, m.district, m.area, m.address, m.dob || '', m.blood || '', paidNow(m) ? 'Paid ' + yearNow() : 'Not paid']);
      const title = 'APBJA members - ' + (q.ds.length === 1 ? q.ds[0] : q.ds.length === DISTRICTS.length ? 'all districts' : q.ds.length + ' districts');
      const sub = list.length + ' members - downloaded by ' + v.name + ' on ' + new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
      const fname = decodeURIComponent(url.pathname.split('/')[4] || 'members.' + q.fmt).replace(/[^\w.-]/g, '');
      const buf = q.fmt === 'pdf' ? pdf(title, sub, head, rows.map(r => r.map(String)), [24, 60, 108, 92, 76, 60, 66, 62, 104, 52, 30, 50])
        : xlsx(title, head, rows, [6, 15, 28, 26, 20, 13, 16, 18, 45, 12, 8, 12]);
      res.writeHead(200, { 'content-type': q.fmt === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${fname}"`, 'cache-control': 'no-store' });
      return res.end(buf);
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') { const t = (req.headers.authorization || '').replace(/^Bearer /, ''); delete S.sessions[t]; save(); return send(res, 200, { ok: true }); }
    if (url.pathname === '/api/upload' && req.method === 'POST') { // admin uploads a news photo or video
      const s2 = session(req), v = s2 && Mb(s2.member); if (!v || !v.admin) return send(res, 403, { error: 'Only the admin can post news' });
      const ct = String(req.headers['content-type'] || ''), ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/3gpp': '3gp' }[ct.split(';')[0]];
      if (!ext) return send(res, 400, { error: 'Use a JPG/PNG photo or an MP4 video' });
      const LIMIT = 150 * 1024 * 1024, name = Date.now().toString(36) + '-' + crypto.randomBytes(6).toString('hex') + '.' + ext, fp = path.join(MEDIA, name);
      if (+(req.headers['content-length'] || 0) > LIMIT) return send(res, 413, { error: 'File too large (max 150 MB)' });
      let n = 0, failed = false; const out = fs.createWriteStream(fp);
      req.on('data', c => { n += c.length; if (n > LIMIT && !failed) { failed = true; req.unpipe(out); out.destroy(); fs.rm(fp, () => {}); send(res, 413, { error: 'File too large (max 150 MB)' }); req.destroy(); } });
      req.pipe(out); out.on('finish', () => { if (!failed) send(res, 200, { url: '/m/' + name }); });
      out.on('error', () => { if (!failed) { failed = true; send(res, 500, { error: 'Could not save the file' }); } });
      return;
    }
    if (url.pathname.startsWith('/m/')) { // news media, with range support so videos can seek
      const f = path.join(MEDIA, path.basename(url.pathname));
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      const size = fs.statSync(f).size, type = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', '3gp': 'video/3gpp' }[path.extname(f).slice(1)] || 'application/octet-stream';
      const r = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      if (r) { let st = r[1] ? +r[1] : size - +r[2], en = r[1] && r[2] ? +r[2] : size - 1; if (!r[1]) en = size - 1; en = Math.min(en, size - 1);
        if (st >= size || st > en) { res.writeHead(416, { 'content-range': 'bytes */' + size }); return res.end(); }
        res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${st}-${en}/${size}`, 'accept-ranges': 'bytes', 'content-length': en - st + 1, 'cache-control': 'public, max-age=31536000, immutable' });
        return fs.createReadStream(f, { start: st, end: en }).pipe(res); }
      res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=31536000, immutable' }); return fs.createReadStream(f).pipe(res);
    }
    if (url.pathname.startsWith('/p/')) {
      const f = path.join(PHOTOS, path.basename(url.pathname));
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable' }); return fs.createReadStream(f).pipe(res);
    }
    if (url.pathname === '/download' || url.pathname === '/apk') { res.writeHead(302, { location: 'https://raw.githubusercontent.com/Mavytechsolutions/newsdesk-reporter/apbja-build/APBJA.apk' }); return res.end(); }
    let f = path.normalize(path.join(PUB, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(PUB, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  } catch (e) { console.error(e); send(res, 500, { error: 'Server problem. Try again.' }); }
}).listen(PORT, () => console.log('APBJA server on', PORT, '— members:', S.members.length));
