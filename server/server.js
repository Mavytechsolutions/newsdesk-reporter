// APBJA member app server. No outside packages: Node 22 only.
// Data lives in /data (db.json + photos/), never in Git.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const PORT = +process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || '/data';
const PUB = path.join(__dirname, '..', 'public');
const DBF = path.join(DATA, 'db.json'), PHOTOS = path.join(DATA, 'photos'), BACK = path.join(DATA, 'backups'), MEDIA = path.join(DATA, 'media');
const { xlsx, pdf } = require('./export');
const OTP = process.env.TEST_OTP || '1234';
const FEE = 110; // membership fee in rupees
const BLOODS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const dobOk = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && +d.slice(0, 4) > 1920 && new Date(d) < new Date();
const extra = a => ({ ...(dobOk(a.dob) ? { dob: a.dob } : {}), ...(BLOODS.includes(a.blood) ? { blood: a.blood } : {}) });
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
const POSTS = [['Honorary President',1],['General Secretary',1],['Treasurer',1],['Publicity Secretary',1],['Vice President',3],['Joint Secretary',3],['Executive Committee Member',8]];
const SLOTS = POSTS.flatMap(([p,c]) => Array.from({length:c}, (_,i) => ({p, no: c>1 ? i+1 : 0})));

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
  rows.forEach(d => { const single = (POSTS.find(p => p[0] === d.post) || [0,1])[1] === 1;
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
const isLead = m => m.post === 'President' || m.post === 'General Secretary'; // Secretary has the same powers as the President
const isLeader = v => v.admin || !!v.head || isLead(v);
const scope = v => v.admin ? DISTRICTS : [...new Set([...(v.head ? v.head.districts : []), ...(isLead(v) ? [v.district] : [])])];
const rank = m => m.post === 'President' ? 0 : m.post === 'Member' ? 99 : 1 + SLOTS.findIndex(s => s.p === m.post && s.no === m.no);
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
const nextMid = () => SERIES + String(Math.max(0, ...S.members.filter(m => !m.admin && new RegExp('^' + SERIES + '\\d{3,}$').test(m.mid || '')).map(m => +m.mid.slice(4))) + 1).padStart(3, '0');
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
function setPresident(d, m) { const old = presOf(d); if (old && old.id !== m.id) { old.post = 'Member'; old.no = 0; } m.district = d; m.post = 'President'; m.no = 0; m.status = 'approved'; if (!m.mid) m.mid = nextMid(); if (!m.approvedAt) m.approvedAt = Date.now(); }
function givePost(m, key) {
  if (key === 'Member') { m.post = 'Member'; m.no = 0; return; }
  if (key === 'President') { setPresident(m.district, m); return; }
  const [p, no] = String(key).split('|'); if (!SLOTS.some(s => s.p === p && s.no === +no)) throw new Error('Unknown designation');
  const t = approved().find(x => x.district === m.district && x.post === p && x.no === +no && x.id !== m.id); if (t) { t.post = 'Member'; t.no = 0; }
  m.post = p; m.no = +no;
}

/* what one member may see */
const PUBLIC = m => ({ ...m });
const SLIM = m => ({ paid:null, state:m.state||null, id:m.id, name:m.name, phone:m.phone, org:m.org, job:m.job, district:m.district, area:m.area, photo:m.photo, post:m.post, no:m.no, status:m.status, admin:m.admin, head:m.head, mid:m.mid, approvedAt:m.approvedAt, approvedBy:m.approvedBy, address:'', note:'' });
const OFFICE = m => ({ ...SLIM(m), address: m.address });
const isOffice = m => m.post !== 'Member' || !!m.head || !!m.state || m.admin;
function view(v) {
  const vis = new Map();
  const put = (m, full) => { if (m && (!vis.has(m.id) || full)) vis.set(m.id, full ? PUBLIC(m) : isOffice(m) ? OFFICE(m) : SLIM(m)); };
  if (v.admin) S.members.forEach(m => put(m, true));
  else {
    const sc = scope(v);
    if (sc.length) S.members.filter(m => sc.includes(m.district)).forEach(m => put(m, true));
    leaders(v).forEach(m => put(m));
  }
  // Strict: a member sees only their OWN district's committee, plus the state committee,
  // the admin and the Heads / In-charges who cover their district. Never another district's members or committee.
  const sc = scope(v);
  approved().filter(m => m.admin || m.state
    || (m.head && (v.admin || m.head.districts.includes(v.district)))
    || (isOffice(m) && (v.admin || m.district === v.district || sc.includes(m.district)))).forEach(m => put(m));
  const msgs = S.msgs.filter(x => x.from === v.id || x.to.includes(v.id)).map(x => x.kind === 'notice' && x.from !== v.id ? { ...x, to: [v.id], read: x.read.includes(v.id) ? [v.id] : [] } : x);
  msgs.forEach(x => { put(Mb(x.from)); x.to.forEach(id => { if (x.kind === 'dm') put(Mb(id)); }); });
  const ab = Mb(v.approvedBy); if (ab) put(ab);
  put(v, true);
  const posts = v.status === 'approved' ? (S.posts || []).slice(-60).reverse().map(x => { const a = Mb(x.by); if (a) put(a); return x; }) : [];
  return { me: v.id, members: [...vis.values()], msgs, posts, editLock: !!S.editLock };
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
    case 'profile': if (S.editLock && !v.admin && v.name) throw new Error('Editing is turned off by the admin'); Object.assign(v, { name: clean(a.name, 80) || v.name, org: clean(a.org, 80), job: clean(a.job, 40), area: clean(a.area, 80), address: clean(a.address, 300) }, extra(a)); if (a.dob === '') delete v.dob; if (a.blood === '') delete v.blood; return;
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
    case 'rmhead': { need(v.admin); tgt().head = null; return; }
    case 'statepost': { // State committee: admin only, any member from any district
      need(v.admin); const m = tgt(); need(!m.admin && m.status === 'approved');
      if (a.key === 'none') { m.state = null; return; }
      const [p, no] = String(a.key).split('|'); if (!SLOTS.some(x => x.p === p && x.no === +no) && p !== 'President') throw new Error('Unknown post');
      S.members.forEach(x => { if (x.id !== m.id && x.state && x.state.p === p && x.state.no === +no) x.state = null; });
      m.state = { p, no: +no }; return;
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
      m.delReq = null; m.post = 'Member'; m.no = 0; m.head = null; m.state = null;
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
      save(); return send(res, 200, { token, state: m ? view(m) : null });
    }
    if (url.pathname === '/api/state') { const s = session(req); if (!s) return send(res, 401, { error: 'Please log in again' }); const m = Mb(s.member); return send(res, 200, { state: m ? view(m) : null }); }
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
      const kind = a.kind === 'payments' ? 'payments' : 'members'; if (kind === 'payments' && !v.admin) return send(res, 403, { error: 'Only the admin can download payments' });
      const tok = crypto.randomBytes(16).toString('hex'); exportsQ.set(tok, { by: v.id, ds, fmt, kind, at: Date.now() });
      const name = kind === 'payments' ? 'APBJA-payments-' + new Date().toISOString().slice(0, 10) + '.' + fmt : (ds.length === 1 ? ds[0] : 'APBJA') + '-members.' + fmt;
      return send(res, 200, { url: '/download/list/' + tok + '/' + encodeURIComponent(name.replace(/\s+/g, '-')) });
    }
    if (url.pathname.startsWith('/download/list/')) {
      const tok = url.pathname.split('/')[3], q = exportsQ.get(tok);
      if (!q || Date.now() - q.at > 15 * 60000) { res.writeHead(410, { 'content-type': 'text/plain' }); return res.end('This download link has expired. Go back to the app and tap Download again.'); }
      const v = Mb(q.by); if (!v) { res.writeHead(403); return res.end(); }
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
