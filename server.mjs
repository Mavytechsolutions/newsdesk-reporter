// ZENZIQ – media products store. No dependencies: Node 22 only.
// Serves /public, takes Razorpay orders, verifies payments, simple admin.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = +process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || '/data';
const PUB = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SETTINGS = path.join(DATA, 'settings.json');
const ORDERS = path.join(DATA, 'orders.json');
fs.mkdirSync(DATA, { recursive: true });

// Prices live on the server only (rupees). The browser never sets the amount.
const PRODUCTS = {
  website:   { name: 'News Website',                     price: 5000 },
  editor:    { name: 'Newsdesk Studio – News Editor',    price: 10000 },
  live:      { name: 'Newsdesk Studio + Live Streaming', price: 20000 },
  app:       { name: 'Own News Mobile App (All-in-one)', price: 50000 },
};

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJSON = (f, v) => { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(v, null, 2)); fs.renameSync(t, f); };
const keys = () => {
  const s = readJSON(SETTINGS, {});
  return { id: s.key_id || process.env.RAZORPAY_KEY_ID || '', secret: s.key_secret || process.env.RAZORPAY_KEY_SECRET || '' };
};

async function rz(k, method, url, body) {
  const r = await fetch('https://api.razorpay.com/v1' + url, {
    method,
    headers: { Authorization: 'Basic ' + Buffer.from(`${k.id}:${k.secret}`).toString('base64'), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.description || `Razorpay error ${r.status}`);
  return j;
}

// --- tiny helpers
const send = (res, code, obj, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((ok, no) => { let d = ''; req.on('data', c => { d += c; if (d.length > 1e5) { no(new Error('too large')); req.destroy(); } }); req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch { no(new Error('bad json')); } }); });
const clean = (v, n = 120) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, n);
const tokens = new Map(); // admin session token -> expiry
const isAdmin = (req) => { const t = (req.headers.authorization || '').replace('Bearer ', ''); const e = tokens.get(t); return e && e > Date.now(); };
const hits = new Map(); // simple rate limit per IP
const limited = (req, max = 20) => { const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress; const now = Date.now(); const a = (hits.get(ip) || []).filter(t => now - t < 60000); a.push(now); hits.set(ip, a); return a.length > max; };
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };

async function api(req, res, url) {
  const p = url.pathname;

  if (p === '/api/config' && req.method === 'GET') {
    const k = keys();
    return send(res, 200, { payments: !!(k.id && k.secret), key_id: k.id, products: PRODUCTS });
  }

  if (p === '/api/order' && req.method === 'POST') {
    if (limited(req, 10)) return send(res, 429, { error: 'Too many tries. Please wait a minute.' });
    const b = await body(req);
    const prod = PRODUCTS[b.product];
    if (!prod) return send(res, 400, { error: 'Please choose a product.' });
    const name = clean(b.name, 80), phone = clean(b.phone, 15).replace(/\D/g, ''), email = clean(b.email, 100), channel = clean(b.channel, 100), notes = clean(b.notes, 500);
    if (name.length < 2) return send(res, 400, { error: 'Please enter your name.' });
    if (!/^[6-9]\d{9}$/.test(phone.slice(-10))) return send(res, 400, { error: 'Please enter a valid 10-digit mobile number.' });
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return send(res, 400, { error: 'Please check your email address.' });
    const k = keys();
    if (!k.id || !k.secret) return send(res, 503, { error: 'Online payment is being set up. Please order on WhatsApp.' });
    const receipt = 'ZQ' + Date.now().toString(36).toUpperCase();
    const o = await rz(k, 'POST', '/orders', { amount: prod.price * 100, currency: 'INR', receipt, notes: { product: b.product, name, phone, channel } });
    const all = readJSON(ORDERS, []);
    all.unshift({ receipt, order_id: o.id, product: b.product, product_name: prod.name, amount: prod.price, name, phone: phone.slice(-10), email, channel, notes, status: 'created', created_at: new Date().toISOString() });
    writeJSON(ORDERS, all);
    return send(res, 200, { order_id: o.id, amount: o.amount, currency: 'INR', key_id: k.id, receipt, product_name: prod.name, prefill: { name, contact: phone.slice(-10), email } });
  }

  if (p === '/api/verify' && req.method === 'POST') {
    const b = await body(req);
    const { razorpay_order_id: oid, razorpay_payment_id: pid, razorpay_signature: sig } = b;
    const k = keys();
    if (!oid || !pid || !sig || !k.secret) return send(res, 400, { error: 'Missing payment details.' });
    const expected = crypto.createHmac('sha256', k.secret).update(`${oid}|${pid}`).digest('hex');
    const all = readJSON(ORDERS, []);
    const o = all.find(x => x.order_id === oid);
    if (!o) return send(res, 404, { error: 'Order not found.' });
    if (!safeEq(expected, sig)) { o.status = 'signature_failed'; writeJSON(ORDERS, all); return send(res, 400, { error: 'Payment could not be verified. If money was taken, contact us on WhatsApp.' }); }
    o.status = 'paid'; o.payment_id = pid; o.paid_at = new Date().toISOString();
    writeJSON(ORDERS, all);
    return send(res, 200, { ok: true, receipt: o.receipt, product_name: o.product_name, amount: o.amount, name: o.name });
  }

  // ---- admin
  if (p === '/api/admin/login' && req.method === 'POST') {
    if (limited(req, 8)) return send(res, 429, { error: 'Too many tries. Wait a minute.' });
    const b = await body(req);
    if (!ADMIN_PASSWORD || !safeEq(b.password || '', ADMIN_PASSWORD)) return send(res, 401, { error: 'Wrong password.' });
    const t = crypto.randomBytes(24).toString('hex'); tokens.set(t, Date.now() + 12 * 3600e3);
    return send(res, 200, { token: t });
  }
  if (p.startsWith('/api/admin/') && !isAdmin(req)) return send(res, 401, { error: 'Please log in.' });
  if (p === '/api/admin/orders' && req.method === 'GET') return send(res, 200, { orders: readJSON(ORDERS, []) });
  if (p === '/api/admin/settings' && req.method === 'GET') { const k = keys(); return send(res, 200, { key_id: k.id, has_secret: !!k.secret }); }
  if (p === '/api/admin/settings' && req.method === 'POST') {
    const b = await body(req);
    const id = clean(b.key_id, 60), secret = String(b.key_secret || '').trim().slice(0, 100);
    if (!/^rzp_(live|test)_[A-Za-z0-9]+$/.test(id)) return send(res, 400, { error: 'Key ID must start with rzp_live_ or rzp_test_' });
    const cur = keys(); const sec = secret || cur.secret;
    if (!sec) return send(res, 400, { error: 'Please enter the Key Secret.' });
    try { await rz({ id, secret: sec }, 'GET', '/orders?count=1'); } catch (e) { return send(res, 400, { error: 'Razorpay did not accept these keys: ' + e.message }); }
    writeJSON(SETTINGS, { key_id: id, key_secret: sec });
    return send(res, 200, { ok: true, key_id: id, mode: id.includes('_live_') ? 'live' : 'test' });
  }
  if (p === '/api/admin/order-status' && req.method === 'POST') {
    const b = await body(req); const all = readJSON(ORDERS, []); const o = all.find(x => x.receipt === b.receipt);
    if (!o) return send(res, 404, { error: 'Not found' });
    if (['paid', 'in_progress', 'delivered', 'created'].includes(b.status)) o.status = b.status;
    writeJSON(ORDERS, all); return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Not found' });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let f = decodeURIComponent(url.pathname);
    if (f.endsWith('/')) f += 'index.html';
    if (!path.extname(f)) f += '.html';
    const full = path.normalize(path.join(PUB, f));
    if (!full.startsWith(PUB) || !fs.existsSync(full)) { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end(fs.readFileSync(path.join(PUB, 'index.html'))); }
    const ext = path.extname(full);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    fs.createReadStream(full).pipe(res);
  } catch (e) {
    console.error(e);
    send(res, 500, { error: e.message || 'Something went wrong' });
  }
}).listen(PORT, () => console.log('ZENZIQ on', PORT));
