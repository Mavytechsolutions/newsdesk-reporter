// Newsdesk Studio accounts + plans. Node 22, no dependencies.
// Sign up / log in (email + password), 3-day free trial, paid plans via Razorpay (MAVY account),
// signed entitlement for the studio (PC + phone), admin page.
// Runs behind nginx at https://mavynews.com/studio/  (nginx strips the /studio prefix).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const PORT = +process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || '/data';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
fs.mkdirSync(DATA, { recursive: true });
// Signing key: made on the server the first time and kept in the data folder (never leaves the server).
const ENT_KEY = (() => {
  const f = path.join(DATA, 'ent_key.pem');
  try { if (!fs.existsSync(f)) { const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }); fs.writeFileSync(f, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 }); } return fs.readFileSync(f, 'utf8'); }
  catch (e) { console.error('signing key error', e); return ''; }
})();
const ENT_PUB = ENT_KEY ? crypto.createPublicKey(ENT_KEY).export({ format: 'jwk' }) : null;
const PUB = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');
const DAY = 86400000;
const TRIAL_DAYS = 3;
const LIFETIME = 4102444800000; // 2100-01-01: "lifetime"

// ---------- plans (prices live only here; the browser never sets an amount) ----------
const PRODUCTS = {
  mobile_m: { name: 'Mobile — 1 month',  track: 'mobile', price: 500,   days: 30 },
  mobile_y: { name: 'Mobile — 1 year',   track: 'mobile', price: 5000,  days: 365 },
  mobile_l: { name: 'Mobile — lifetime', track: 'mobile', price: 20000, life: true },
  pc_m:     { name: 'PC + Mobile — 1 month',  track: 'pc', price: 1000,  days: 30 },
  pc_y:     { name: 'PC + Mobile — 1 year',   track: 'pc', price: 10000, days: 365 },
  pc_l:     { name: 'PC + Mobile — lifetime', track: 'pc', price: 40000, life: true },
  live_m:   { name: 'Live streaming add-on — 1 month', track: 'live', price: 500, days: 30, needsPc: true },
};

// ---------- database ----------
const db = new DatabaseSync(path.join(DATA, 'studio.db'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, phone TEXT, salt TEXT, hash TEXT,
  created INTEGER, trial INTEGER DEFAULT 0, mobile INTEGER DEFAULT 0, pc INTEGER DEFAULT 0, live INTEGER DEFAULT 0, disabled INTEGER DEFAULT 0, note TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, uid INTEGER, device TEXT, platform TEXT, created INTEGER, seen INTEGER);
CREATE TABLE IF NOT EXISTS trials(device TEXT PRIMARY KEY, uid INTEGER, created INTEGER);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, uid INTEGER, product TEXT, amount INTEGER, order_id TEXT UNIQUE, payment_id TEXT,
  status TEXT, created INTEGER, applied INTEGER DEFAULT 0, via TEXT);
CREATE TABLE IF NOT EXISTS tickets(k TEXT PRIMARY KEY, uid INTEGER, product TEXT, exp INTEGER);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS coupons(code TEXT PRIMARY KEY, pct INTEGER, active INTEGER DEFAULT 1, uses INTEGER DEFAULT 0, note TEXT, created INTEGER);`);
for (const sql of ['ALTER TABLE tickets ADD COLUMN coupon TEXT', 'ALTER TABLE payments ADD COLUMN coupon TEXT']) { try { db.exec(sql); } catch {} }
if (!db.prepare('SELECT COUNT(*) n FROM coupons').get().n) for (const [c, pct] of [['8886688100', 100], ['8886688050', 50], ['8886688090', 90]])
  db.prepare('INSERT INTO coupons(code,pct,active,uses,note,created) VALUES(?,?,1,0,?,?)').run(c, pct, 'starter code', Date.now());
const q = (sql) => db.prepare(sql);
const getSet = (k, d = '') => { const r = q('SELECT v FROM settings WHERE k=?').get(k); return r ? r.v : d; };
const putSet = (k, v) => q('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v ?? ''));
const rzKeys = () => ({ id: getSet('rz_key_id', process.env.RAZORPAY_KEY_ID || ''), secret: getSet('rz_key_secret', process.env.RAZORPAY_KEY_SECRET || '') });
const maxDevices = () => Math.max(1, +getSet('max_devices', '2') || 2);
const supportWa = () => getSet('support_wa', '918886688864');

// ---------- helpers ----------
const send = (res, code, obj, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS, ...h }); res.end(JSON.stringify(obj)); };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const readBody = (req, raw = false) => new Promise((ok, no) => { let d = ''; req.on('data', c => { d += c; if (d.length > 2e5) { no(new Error('too large')); req.destroy(); } });
  req.on('end', () => { if (raw) return ok(d); try { ok(d ? JSON.parse(d) : {}); } catch { no(new Error('bad json')); } }); });
const clean = (v, n = 120) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, n);
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const ipOf = (req) => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
const hits = new Map();
const limited = (req, key, max) => { const k = key + '|' + ipOf(req), now = Date.now(); const a = (hits.get(k) || []).filter(t => now - t < 60000); a.push(now); hits.set(k, a); return a.length > max; };
setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.some(t => now - t < 60000)) hits.delete(k); q('DELETE FROM tickets WHERE exp<?').run(now); }, 300000).unref();
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32, { N: 16384 }).toString('hex');
const newToken = () => crypto.randomBytes(24).toString('base64url');
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

function entitlement(u, device) {
  const now = Date.now();
  return { u: u.id, e: u.email, n: u.name || '', now, trial: u.trial || 0, mobile: u.mobile || 0, pc: u.pc || 0, live: u.live || 0, dev: device || '' };
}
function signEnt(ent) {
  const body = Buffer.from(JSON.stringify(ent)).toString('base64url');
  if (!ENT_KEY) return body + '.';
  const sig = crypto.sign('sha256', Buffer.from(body), { key: ENT_KEY, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return body + '.' + sig;
}
function userOut(u, device) {
  const ent = entitlement(u, device);
  return { user: { email: u.email, name: u.name || '', phone: u.phone || '' }, ent, ent_token: signEnt(ent), support_wa: supportWa(), payments: !!(rzKeys().id && rzKeys().secret) };
}
function auth(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!t) return null;
  const s = q('SELECT * FROM sessions WHERE token=?').get(t);
  if (!s) return null;
  const u = q('SELECT * FROM users WHERE id=?').get(s.uid);
  if (!u || u.disabled) return null;
  q('UPDATE sessions SET seen=? WHERE token=?').run(Date.now(), t);
  return { u, s };
}
function openSession(u, device, platform) {
  const token = newToken(), now = Date.now();
  q('DELETE FROM sessions WHERE uid=? AND device=?').run(u.id, device);
  q('INSERT INTO sessions(token,uid,device,platform,created,seen) VALUES(?,?,?,?,?,?)').run(token, u.id, device, platform, now, now);
  // device limit: keep the newest N devices, sign out the oldest
  const all = q('SELECT token FROM sessions WHERE uid=? ORDER BY seen DESC').all(u.id);
  for (const r of all.slice(maxDevices())) q('DELETE FROM sessions WHERE token=?').run(r.token);
  return token;
}
function applyPayment(p) {
  if (p.applied) return false;
  const prod = PRODUCTS[p.product]; if (!prod) return false;
  const u = q('SELECT * FROM users WHERE id=?').get(p.uid); if (!u) return false;
  const now = Date.now(), cur = u[prod.track] || 0;
  const next = prod.life ? LIFETIME : Math.max(cur, now) + prod.days * DAY;
  q(`UPDATE users SET ${prod.track}=? WHERE id=?`).run(Math.max(cur, next), u.id);
  q('UPDATE payments SET applied=1, status=? WHERE id=?').run('paid', p.id);
  if (p.coupon) q('UPDATE coupons SET uses=uses+1 WHERE code=?').run(p.coupon);
  return true;
}
async function rz(method, url, body) {
  const k = rzKeys();
  const r = await fetch('https://api.razorpay.com/v1' + url, { method, signal: AbortSignal.timeout(20000),
    headers: { Authorization: 'Basic ' + Buffer.from(`${k.id}:${k.secret}`).toString('base64'), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.description || `Razorpay error ${r.status}`);
  return j;
}
function couponFor(code) {
  const c = String(code || '').replace(/\s/g, '').toUpperCase().slice(0, 40);
  if (!c) return null;
  const r = q('SELECT * FROM coupons WHERE code=? AND active=1').get(c);
  return r ? { code: r.code, pct: Math.max(0, Math.min(100, r.pct | 0)) } : null;
}
const priceAfter = (price, pct) => pct >= 100 ? 0 : Math.max(1, Math.round(price * (100 - pct) / 100));
const adminTokens = new Map();
const isAdmin = (req) => { const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, ''); const e = adminTokens.get(t); return !!(e && e > Date.now()); };
const plansOut = () => Object.entries(PRODUCTS).map(([id, p]) => ({ id, name: p.name, track: p.track, price: p.price, days: p.days || 0, life: !!p.life }));

// ---------- API ----------
async function api(req, res, p) {
  const M = req.method;
  if (p === '/api/health') return send(res, 200, { ok: true });
  if (p === '/api/pubkey') return send(res, 200, { jwk: ENT_PUB });
  if (p === '/api/plans' && M === 'GET') return send(res, 200, { plans: plansOut(), trial_days: TRIAL_DAYS, payments: !!(rzKeys().id && rzKeys().secret), support_wa: supportWa() });

  if (p === '/api/signup' && M === 'POST') {
    if (limited(req, 'signup', 8)) return send(res, 429, { error: 'Too many tries. Please wait a minute.' });
    const b = await readBody(req);
    const email = clean(b.email, 120).toLowerCase(), name = clean(b.name, 80), phone = clean(b.phone, 15).replace(/\D/g, '').slice(-10);
    const pw = String(b.password || ''), device = clean(b.device, 64), platform = b.platform === 'phone' ? 'phone' : 'pc';
    if (!emailOk(email)) return send(res, 400, { error: 'Please enter a valid email address.' });
    if (name.length < 2) return send(res, 400, { error: 'Please enter your name or channel name.' });
    if (pw.length < 6) return send(res, 400, { error: 'Choose a password with at least 6 characters.' });
    if (!device) return send(res, 400, { error: 'Device missing. Please reload and try again.' });
    if (q('SELECT id FROM users WHERE email=?').get(email)) return send(res, 409, { error: 'This email already has an account. Please log in.' });
    const now = Date.now(), salt = crypto.randomBytes(16).toString('hex');
    const usedTrial = q('SELECT uid FROM trials WHERE device=?').get(device);
    const trial = usedTrial ? 0 : now + TRIAL_DAYS * DAY;
    const r = q('INSERT INTO users(email,name,phone,salt,hash,created,trial) VALUES(?,?,?,?,?,?,?)').run(email, name, phone, salt, hashPw(pw, salt), now, trial);
    const u = q('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid);
    if (!usedTrial) q('INSERT OR IGNORE INTO trials(device,uid,created) VALUES(?,?,?)').run(device, u.id, now);
    const token = openSession(u, device, platform);
    return send(res, 200, { token, ...userOut(u, device), trial_used_on_device: !!usedTrial });
  }

  if (p === '/api/login' && M === 'POST') {
    if (limited(req, 'login', 10)) return send(res, 429, { error: 'Too many tries. Please wait a minute.' });
    const b = await readBody(req);
    const email = clean(b.email, 120).toLowerCase(), pw = String(b.password || ''), device = clean(b.device, 64), platform = b.platform === 'phone' ? 'phone' : 'pc';
    const u = q('SELECT * FROM users WHERE email=?').get(email);
    if (!u || !safeEq(hashPw(pw, u.salt), u.hash)) return send(res, 401, { error: 'Wrong email or password.' });
    if (u.disabled) return send(res, 403, { error: 'This account is blocked. Please contact support.' });
    if (!device) return send(res, 400, { error: 'Device missing. Please reload and try again.' });
    const token = openSession(u, device, platform);
    return send(res, 200, { token, ...userOut(u, device) });
  }

  if (p === '/api/me' && M === 'GET') {
    const a = auth(req); if (!a) return send(res, 401, { error: 'Please log in again.' });
    return send(res, 200, userOut(a.u, a.s.device));
  }
  if (p === '/api/logout' && M === 'POST') {
    const a = auth(req); if (a) q('DELETE FROM sessions WHERE token=?').run(a.s.token);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/password' && M === 'POST') {
    const a = auth(req); if (!a) return send(res, 401, { error: 'Please log in again.' });
    const b = await readBody(req);
    if (!safeEq(hashPw(String(b.old || ''), a.u.salt), a.u.hash)) return send(res, 400, { error: 'Your current password is wrong.' });
    if (String(b.new || '').length < 6) return send(res, 400, { error: 'Choose a new password with at least 6 characters.' });
    const salt = crypto.randomBytes(16).toString('hex');
    q('UPDATE users SET salt=?, hash=? WHERE id=?').run(salt, hashPw(String(b.new), salt), a.u.id);
    q('DELETE FROM sessions WHERE uid=? AND token<>?').run(a.u.id, a.s.token);
    return send(res, 200, { ok: true });
  }

  if (p === '/api/coupon' && M === 'POST') {
    if (limited(req, 'coupon', 15)) return send(res, 429, { error: 'Too many tries. Please wait a minute.' });
    const a = auth(req); if (!a) return send(res, 401, { error: 'Please log in again.' });
    const b = await readBody(req); const c = couponFor(b.code);
    if (!c) return send(res, 404, { error: 'This coupon code is not valid.' });
    return send(res, 200, { code: c.code, pct: c.pct, prices: Object.fromEntries(Object.entries(PRODUCTS).map(([id, p]) => [id, priceAfter(p.price, c.pct)])) });
  }
  // studio asks for a short-lived payment ticket, then opens the pay page with it
  if (p === '/api/payticket' && M === 'POST') {
    const a = auth(req); if (!a) return send(res, 401, { error: 'Please log in again.' });
    const b = await readBody(req); const prod = PRODUCTS[b.product];
    if (!prod) return send(res, 400, { error: 'Please choose a plan.' });
    if (prod.needsPc && !(a.u.pc > Date.now())) return send(res, 400, { error: 'Live streaming needs an active PC plan. Please buy a PC plan first.' });
    let cp = null;
    if (b.coupon) { cp = couponFor(b.coupon); if (!cp) return send(res, 400, { error: 'This coupon code is not valid.' }); }
    if (cp && cp.pct >= 100) {
      const now = Date.now();
      const r = q('INSERT INTO payments(uid,product,amount,order_id,status,created,via,coupon) VALUES(?,?,?,?,?,?,?,?)').run(a.u.id, b.product, 0, 'coupon-' + newToken().slice(0, 12), 'free', now, 'coupon', cp.code);
      applyPayment(q('SELECT * FROM payments WHERE id=?').get(r.lastInsertRowid));
      q("UPDATE payments SET status='free' WHERE id=?").run(r.lastInsertRowid);
      return send(res, 200, { free: true, plan: prod.name, ...userOut(q('SELECT * FROM users WHERE id=?').get(a.u.id), a.s.device) });
    }
    const k = newToken(); q('INSERT INTO tickets(k,uid,product,exp,coupon) VALUES(?,?,?,?,?)').run(k, a.u.id, b.product, Date.now() + 30 * 60000, cp ? cp.code : null);
    return send(res, 200, { ticket: k, url: 'pay?k=' + k });
  }
  // pay page: ticket -> Razorpay order
  if (p === '/api/payorder' && M === 'POST') {
    if (limited(req, 'order', 15)) return send(res, 429, { error: 'Too many tries. Please wait a minute.' });
    const b = await readBody(req);
    const t = q('SELECT * FROM tickets WHERE k=?').get(clean(b.k, 80));
    if (!t || t.exp < Date.now()) return send(res, 400, { error: 'This payment link has expired. Please press Buy again in Newsdesk Studio.' });
    const u = q('SELECT * FROM users WHERE id=?').get(t.uid), prod = PRODUCTS[t.product];
    if (!u || !prod) return send(res, 400, { error: 'Plan not found.' });
    const k = rzKeys(); if (!k.id || !k.secret) return send(res, 503, { error: 'Online payment is being set up. Please try again later.' });
    const cp = t.coupon ? couponFor(t.coupon) : null, price = cp ? priceAfter(prod.price, cp.pct) : prod.price;
    const receipt = 'NDS' + u.id + '-' + Date.now().toString(36).toUpperCase();
    const o = await rz('POST', '/orders', { amount: price * 100, currency: 'INR', receipt, notes: { product: t.product, uid: String(u.id), email: u.email, coupon: cp ? cp.code : '' } });
    q('INSERT INTO payments(uid,product,amount,order_id,status,created,via,coupon) VALUES(?,?,?,?,?,?,?,?)').run(u.id, t.product, price, o.id, 'created', Date.now(), 'razorpay', cp ? cp.code : null);
    return send(res, 200, { order_id: o.id, amount: o.amount, currency: 'INR', key_id: k.id, plan: prod.name, price, full_price: prod.price, coupon: cp ? cp.code + ' (' + cp.pct + '% off)' : '', prefill: { name: u.name || '', email: u.email, contact: u.phone || '' } });
  }
  if (p === '/api/paycheck' && M === 'POST') {
    const b = await readBody(req);
    const order_id = clean(b.order_id, 60), payment_id = clean(b.payment_id, 60), sig = clean(b.signature, 200);
    const k = rzKeys();
    const exp = crypto.createHmac('sha256', k.secret).update(order_id + '|' + payment_id).digest('hex');
    if (!k.secret || !safeEq(exp, sig)) return send(res, 400, { error: 'Payment could not be verified. If money was taken, it will be added automatically or refunded.' });
    const pay = q('SELECT * FROM payments WHERE order_id=?').get(order_id);
    if (!pay) return send(res, 404, { error: 'Order not found.' });
    q('UPDATE payments SET payment_id=? WHERE id=?').run(payment_id, pay.id);
    applyPayment(q('SELECT * FROM payments WHERE id=?').get(pay.id));
    const u = q('SELECT * FROM users WHERE id=?').get(pay.uid);
    return send(res, 200, { ok: true, plan: PRODUCTS[pay.product].name, until: u[PRODUCTS[pay.product].track] });
  }
  // Razorpay webhook (payment.captured / order.paid) — backup in case the buyer closes the window early
  if (p === '/api/webhook' && M === 'POST') {
    const raw = await readBody(req, true);
    const secret = getSet('rz_webhook_secret');
    const sig = req.headers['x-razorpay-signature'] || '';
    if (!secret || !safeEq(crypto.createHmac('sha256', secret).update(raw).digest('hex'), sig)) return send(res, 400, { error: 'bad signature' });
    let ev = {}; try { ev = JSON.parse(raw); } catch {}
    const pm = ev?.payload?.payment?.entity, od = ev?.payload?.order?.entity;
    const order_id = (od && od.id) || (pm && pm.order_id);
    if (order_id && (ev.event === 'payment.captured' || ev.event === 'order.paid')) {
      const pay = q('SELECT * FROM payments WHERE order_id=?').get(order_id);
      if (pay) { if (pm && pm.id) q('UPDATE payments SET payment_id=? WHERE id=?').run(pm.id, pay.id); applyPayment(q('SELECT * FROM payments WHERE id=?').get(pay.id)); }
    }
    return send(res, 200, { ok: true });
  }
  // Google Play billing (phone app) — next phase
  if (p === '/api/play/verify') return send(res, 501, { error: 'Google Play purchases are coming soon.' });

  // ---------- admin ----------
  if (p === '/api/admin/login' && M === 'POST') {
    if (limited(req, 'admin', 6)) return send(res, 429, { error: 'Too many tries. Please wait a minute.' });
    const b = await readBody(req);
    if (!ADMIN_PASSWORD || !safeEq(String(b.password || ''), ADMIN_PASSWORD)) return send(res, 401, { error: 'Wrong password.' });
    const t = newToken(); adminTokens.set(t, Date.now() + 12 * 3600000); return send(res, 200, { token: t });
  }
  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return send(res, 401, { error: 'Please log in.' });
    if (p === '/api/admin/users' && M === 'GET') {
      const s = '%' + clean(new URL(req.url, 'http://x').searchParams.get('q') || '', 80).toLowerCase() + '%';
      const users = q('SELECT id,email,name,phone,created,trial,mobile,pc,live,disabled,note FROM users WHERE lower(email) LIKE ? OR lower(name) LIKE ? OR phone LIKE ? ORDER BY id DESC LIMIT 300').all(s, s, s);
      const counts = q('SELECT COUNT(*) n, SUM(pc>?) pc, SUM(mobile>?) mob, SUM(trial>?) tr FROM users').get(Date.now(), Date.now(), Date.now());
      return send(res, 200, { users, counts, now: Date.now() });
    }
    if (p === '/api/admin/payments' && M === 'GET') {
      const rows = q('SELECT p.*, u.email FROM payments p LEFT JOIN users u ON u.id=p.uid ORDER BY p.id DESC LIMIT 300').all();
      const total = q("SELECT COALESCE(SUM(amount),0) t FROM payments WHERE status='paid'").get().t;
      return send(res, 200, { payments: rows, total });
    }
    if (p === '/api/admin/grant' && M === 'POST') {
      const b = await readBody(req); const u = q('SELECT * FROM users WHERE id=?').get(+b.uid);
      if (!u || !['mobile', 'pc', 'live', 'trial'].includes(b.track)) return send(res, 400, { error: 'Bad request' });
      let v; const now = Date.now();
      if (b.mode === 'life') v = LIFETIME; else if (b.mode === 'off') v = 0; else v = Math.max(u[b.track] || 0, now) + Math.max(1, Math.min(3650, +b.days || 30)) * DAY;
      q(`UPDATE users SET ${b.track}=? WHERE id=?`).run(v, u.id);
      q('INSERT INTO payments(uid,product,amount,order_id,status,created,applied,via) VALUES(?,?,?,?,?,?,1,?)').run(u.id, b.track + ':' + (b.mode || b.days), +b.amount || 0, 'manual-' + newToken().slice(0, 10), +b.amount ? 'paid' : 'free', now, 'admin');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/user' && M === 'POST') {
      const b = await readBody(req); const u = q('SELECT * FROM users WHERE id=?').get(+b.uid);
      if (!u) return send(res, 404, { error: 'Not found' });
      if (b.password) { if (String(b.password).length < 6) return send(res, 400, { error: 'At least 6 characters' }); const salt = crypto.randomBytes(16).toString('hex'); q('UPDATE users SET salt=?,hash=? WHERE id=?').run(salt, hashPw(String(b.password), salt), u.id); q('DELETE FROM sessions WHERE uid=?').run(u.id); }
      if (b.disabled != null) { q('UPDATE users SET disabled=? WHERE id=?').run(b.disabled ? 1 : 0, u.id); if (b.disabled) q('DELETE FROM sessions WHERE uid=?').run(u.id); }
      if (b.note != null) q('UPDATE users SET note=? WHERE id=?').run(clean(b.note, 300), u.id);
      if (b.logout_all) q('DELETE FROM sessions WHERE uid=?').run(u.id);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/coupons' && M === 'GET') return send(res, 200, { coupons: q('SELECT * FROM coupons ORDER BY created DESC').all() });
    if (p === '/api/admin/coupons' && M === 'POST') {
      const b = await readBody(req); const code = String(b.code || '').replace(/\s/g, '').toUpperCase().slice(0, 40);
      if (!code) return send(res, 400, { error: 'Enter a code' });
      if (b.delete) { q('DELETE FROM coupons WHERE code=?').run(code); return send(res, 200, { ok: true }); }
      const pct = Math.max(1, Math.min(100, +b.pct || 0));
      q('INSERT INTO coupons(code,pct,active,uses,note,created) VALUES(?,?,?,0,?,?) ON CONFLICT(code) DO UPDATE SET pct=excluded.pct, active=excluded.active, note=excluded.note').run(code, pct, b.active === false ? 0 : 1, clean(b.note, 120), Date.now());
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/settings' && M === 'GET') {
      const k = rzKeys();
      return send(res, 200, { rz_key_id: k.id, rz_secret_set: !!k.secret, rz_webhook_set: !!getSet('rz_webhook_secret'), support_wa: supportWa(), max_devices: maxDevices(), signing: !!ENT_KEY });
    }
    if (p === '/api/admin/settings' && M === 'POST') {
      const b = await readBody(req);
      if (b.rz_key_id != null) putSet('rz_key_id', clean(b.rz_key_id, 60));
      if (b.rz_key_secret) putSet('rz_key_secret', clean(b.rz_key_secret, 100));
      if (b.rz_webhook_secret) putSet('rz_webhook_secret', clean(b.rz_webhook_secret, 100));
      if (b.support_wa) putSet('support_wa', clean(b.support_wa, 15).replace(/\D/g, ''));
      if (b.max_devices) putSet('max_devices', Math.max(1, Math.min(10, +b.max_devices || 2)));
      return send(res, 200, { ok: true });
    }
  }
  return send(res, 404, { error: 'Not found' });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    let p = url.pathname.replace(/^\/studio(?=\/|$)/, '') || '/';
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    if (p.startsWith('/api/')) return await api(req, res, p);
    const page = { '/': 'index.html', '/pay': 'pay.html', '/admin': 'admin.html' }[p] || p.slice(1);
    const f = path.join(PUB, path.normalize(page).replace(/^(\.\.[/\\])+/, ''));
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
    fs.createReadStream(f).pipe(res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: e.message || 'Server error' });
  }
});
server.listen(PORT, () => console.log('Newsdesk Studio accounts on :' + PORT + ' public key ' + JSON.stringify(ENT_PUB)));
