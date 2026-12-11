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
const FILES = path.join(DATA, 'files.json');      // paid downloads (metadata)
const FDIR = path.join(DATA, 'files');            // paid downloads (the files – never public)
fs.mkdirSync(FDIR, { recursive: true });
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

const files = () => readJSON(FILES, []);
const fileById = (id) => files().find(f => f.id === id);

// Built-in online tools shipped with this repo (kept outside /public, so they are never served free).
// Created once with these defaults; price, title and access time can then be changed in admin.
// The tool file itself is refreshed from the repo on every start.
const BUILTIN_TOOLS = [
  { id: 'rti-maker', src: 'tools/rti-maker.html', filename: 'rti-maker.html', title: 'RTI Application Maker', title_te: 'RTI దరఖాస్తు తయారీ',
    desc: 'Type your questions, get a print-ready Telugu RTI application with today\'s date, your name and address filled in. Every PDF is saved for you.', price: 10, access_hours: 720 },
];
try {
  const all = files(); let changed = false;
  for (const t of BUILTIN_TOOLS) {
    const src = path.join(path.dirname(new URL(import.meta.url).pathname), t.src); if (!fs.existsSync(src)) continue;
    const buf = fs.readFileSync(src), sha = crypto.createHash('sha256').update(buf).digest('hex');
    let f = all.find(x => x.id === t.id);
    if (!f) { f = { id: t.id, title: t.title, title_te: t.title_te, desc: t.desc, price: t.price, access_hours: t.access_hours, active: true, created_at: new Date().toISOString() }; all.push(f); changed = true; }
    if (f.sha256 !== sha || !fs.existsSync(path.join(FDIR, f.id + '.bin'))) {
      fs.writeFileSync(path.join(FDIR, f.id + '.bin'), buf);
      Object.assign(f, { filename: t.filename, mime: 'text/html; charset=utf-8', size: buf.length, sha256: sha, uploaded_at: new Date().toISOString() }); changed = true;
    }
  }
  if (changed) writeJSON(FILES, all);
} catch (e) { console.error('built-in tools:', e); }
const publicFile = (f) => ({ id: f.id, title: f.title, title_te: f.title_te, desc: f.desc, price: f.price, online: f.mime.startsWith('text/html'), access_hours: f.access_hours || 24 });
const accessUntil = (o, f) => new Date(Date.parse(o.paid_at || o.created_at) + (f?.access_hours || 24) * 3600e3).toISOString();
const dlLinks = (o) => { if (!o.dl_token) return {}; const html = (fileById(o.file_id)?.mime || o.mime || '').startsWith('text/html');
  return { token: o.dl_token, online: html, use: html ? `/api/use/${o.dl_token}` : null, download: html ? null : `/api/download/${o.dl_token}`, page: `/tool/${o.file_id}#t=${o.dl_token}`, expires_at: accessUntil(o, fileById(o.file_id)) }; };
const htmlMsg = (res, code, msg) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:17px/1.6 system-ui,sans-serif;background:#0A0E1A;color:#EEF1F8;padding:28px;max-width:560px;margin:auto"><p><b>ZENZIQ</b></p><p>${msg}</p><style>a{color:#FFB020}</style>`); };
// Make sure a file order is really paid (used when the browser closed before /api/verify).
async function confirmWithRazorpay(o) {
  if (o.status !== 'created') return o.status === 'paid' || o.status === 'delivered';
  const k = keys(); if (!k.secret) return false;
  const p = await rz(k, 'GET', `/orders/${o.order_id}/payments`);
  let pay = (p.items || []).find(x => x.status === 'captured');
  const auth = (p.items || []).find(x => x.status === 'authorized');
  if (!pay && auth) { try { pay = await rz(k, 'POST', `/payments/${auth.id}/capture`, { amount: auth.amount, currency: 'INR' }); } catch {} }
  if (!pay || pay.status !== 'captured' || pay.amount !== o.amount * 100) return false;
  markPaid(o, pay.id); return true;
}
function markPaid(o, pid) {
  o.status = 'paid'; o.payment_id = pid; o.paid_at = o.paid_at || new Date().toISOString();
  if (o.file_id && !o.dl_token) { o.dl_token = crypto.randomBytes(20).toString('hex'); o.mime = fileById(o.file_id)?.mime; }
}
const rawBody = (req, max) => new Promise((ok, no) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { no(new Error('Piece too large')); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); });
const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'file';

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };

async function api(req, res, url) {
  const p = url.pathname;

  if (p === '/api/config' && req.method === 'GET') {
    const k = keys();
    return send(res, 200, { payments: !!(k.id && k.secret), key_id: k.id, products: PRODUCTS, files: files().filter(f => f.active && f.size).map(publicFile) });
  }

  if (p === '/api/order' && req.method === 'POST') {
    if (limited(req, 10)) return send(res, 429, { error: 'Too many tries. Please wait a minute.' });
    const b = await body(req);
    let prod = PRODUCTS[b.product], fileId = null;
    if (!prod && b.file_id) { const f = fileById(b.file_id); if (f && f.active && f.size) { prod = { name: f.title, price: f.price }; fileId = f.id; } }
    if (!prod) return send(res, 400, { error: 'Please choose a product.' });
    const name = clean(b.name, 80), phone = clean(b.phone, 15).replace(/\D/g, ''), email = clean(b.email, 100), channel = clean(b.channel, 100), notes = clean(b.notes, 500);
    if (name.length < 2) return send(res, 400, { error: 'Please enter your name.' });
    if (!/^[6-9]\d{9}$/.test(phone.slice(-10))) return send(res, 400, { error: 'Please enter a valid 10-digit mobile number.' });
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return send(res, 400, { error: 'Please check your email address.' });
    const k = keys();
    if (!k.id || !k.secret) return send(res, 503, { error: 'Online payment is being set up. Please order on WhatsApp.' });
    const receipt = 'ZQ' + Date.now().toString(36).toUpperCase();
    const o = await rz(k, 'POST', '/orders', { amount: prod.price * 100, currency: 'INR', receipt, notes: { product: fileId ? 'file:' + fileId : b.product, name, phone, channel } });
    const all = readJSON(ORDERS, []);
    all.unshift({ receipt, order_id: o.id, product: fileId ? 'file' : b.product, file_id: fileId, product_name: prod.name, amount: prod.price, name, phone: phone.slice(-10), email, channel, notes, status: 'created', created_at: new Date().toISOString() });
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
    markPaid(o, pid);
    writeJSON(ORDERS, all);
    return send(res, 200, { ok: true, receipt: o.receipt, product_name: o.product_name, amount: o.amount, name: o.name, file_id: o.file_id, ...dlLinks(o) });
  }

  // ---- paid files / online tools
  // HTML tools are only USED online (never downloaded). Every PDF the buyer makes is saved on the server for them.
  const tm = p.match(/^\/api\/(use|download|access)\/([a-f0-9]{40})$/);
  if (tm && req.method === 'GET') {
    const o = readJSON(ORDERS, []).find(x => x.dl_token === tm[2] && ['paid', 'delivered'].includes(x.status));
    const f = o && fileById(o.file_id); const fp = f && path.join(FDIR, f.id + '.bin');
    if (tm[1] === 'access') {
      if (!o) return send(res, 404, { error: 'Link not valid.' });
      return send(res, 200, { receipt: o.receipt, product_name: o.product_name, file_id: o.file_id, online: !!f?.mime?.startsWith('text/html'), expires_at: accessUntil(o, f), pdfs: (o.pdfs || []).map(({ id, name, size, created_at }) => ({ id, name, size, created_at })) });
    }
    if (!f || !fs.existsSync(fp)) return htmlMsg(res, 404, 'This link is not valid. Please message ZENZIQ on WhatsApp +91 99599 59524 with your Order ID.');
    if (f.mime.startsWith('text/html')) {
      if (tm[1] !== 'use') return htmlMsg(res, 403, 'This tool can only be used online. <a href="/tool/' + f.id + '">Open it here</a>.');
      if (Date.parse(accessUntil(o, f)) < Date.now()) return htmlMsg(res, 403, `Your access time is over. Your saved PDFs are still here: <a href="/tool/${f.id}#t=${o.dl_token}">My PDFs</a>. To make a new application, please buy access again.`);
      let html = fs.readFileSync(fp, 'utf8');
      const inj = `<script>window.__ZQ=${JSON.stringify({ t: o.dl_token, until: accessUntil(o, f), tool: f.id })};</script><script src="/zq-tool.js"></script>`;
      html = html.includes('</body>') ? html.replace(/<\/body>(?![\s\S]*<\/body>)/, inj + '</body>') : html + inj;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer' });
      return res.end(html);
    }
    res.writeHead(200, { 'Content-Type': f.mime, 'Content-Length': fs.statSync(fp).size, 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'Content-Disposition': `attachment; filename="${f.filename.replace(/[^\w.\- ]/g, '_')}"` });
    return fs.createReadStream(fp).pipe(res);
  }
  // Buyer's PDFs: upload in pieces (each under 1 MB), list, download again any time.
  const pm = p.match(/^\/api\/pdf\/([a-f0-9]{40})(?:\/([a-z0-9]{8,40}))?$/);
  if (pm) {
    const all = readJSON(ORDERS, []); const o = all.find(x => x.dl_token === pm[1] && ['paid', 'delivered'].includes(x.status));
    if (!o) return send(res, 404, { error: 'Link not valid.' });
    const dir = path.join(DATA, 'pdfs', o.receipt); fs.mkdirSync(dir, { recursive: true });
    if (req.method === 'GET' && pm[2]) {
      const d = (o.pdfs || []).find(x => x.id === pm[2]); const fp = d && path.join(dir, d.id + '.pdf');
      if (!d || !fs.existsSync(fp)) return htmlMsg(res, 404, 'PDF not found.');
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': fs.statSync(fp).size, 'Cache-Control': 'private, no-store',
        'Content-Disposition': `${url.searchParams.get('view') === '1' ? 'inline' : 'attachment'}; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(d.name)}` });
      return fs.createReadStream(fp).pipe(res);
    }
    if (req.method === 'POST') {
      const f = fileById(o.file_id);
      if (Date.parse(accessUntil(o, f)) + 3600e3 < Date.now()) return send(res, 403, { error: 'Access time is over.' });
      if ((o.pdfs || []).length >= 200) return send(res, 400, { error: 'Too many PDFs.' });
      const up = (url.searchParams.get('u') || '').replace(/[^a-z0-9]/g, '').slice(0, 30), i = +url.searchParams.get('i');
      if (!up) return send(res, 400, { error: 'Bad upload' });
      const part = path.join(dir, up + '.part');
      if (url.searchParams.get('done') !== '1') {
        const buf = await rawBody(req, 900 * 1024);
        if (i === 0) fs.writeFileSync(part, buf); else { if (!fs.existsSync(part) || fs.statSync(part).size > 40e6) return send(res, 400, { error: 'Bad upload' }); fs.appendFileSync(part, buf); }
        return send(res, 200, { ok: true });
      }
      if (!fs.existsSync(part) || fs.statSync(part).size !== +url.searchParams.get('size')) return send(res, 400, { error: 'Upload incomplete' });
      const head = Buffer.alloc(5); const fd = fs.openSync(part, 'r'); fs.readSync(fd, head, 0, 5, 0); fs.closeSync(fd);
      if (head.toString() !== '%PDF-') { fs.rmSync(part); return send(res, 400, { error: 'Not a PDF' }); }
      const id = up; fs.renameSync(part, path.join(dir, id + '.pdf'));
      o.pdfs = o.pdfs || []; o.pdfs.unshift({ id, name: clean(url.searchParams.get('name'), 120) || 'RTI application.pdf', size: +url.searchParams.get('size'), created_at: new Date().toISOString() });
      writeJSON(ORDERS, all); return send(res, 200, { ok: true, id });
    }
  }
  if (p === '/api/recover' && req.method === 'POST') {
    if (limited(req, 8)) return send(res, 429, { error: 'Too many tries. Please wait a minute.' });
    const b = await body(req); const phone = String(b.phone || '').replace(/\D/g, '').slice(-10); const rc = clean(b.receipt, 20).toUpperCase();
    const all = readJSON(ORDERS, []); const o = all.find(x => x.receipt === rc && x.phone === phone && x.file_id);
    if (!o) return send(res, 404, { error: 'No order found for this mobile number and Order ID.' });
    let ok = false; try { ok = await confirmWithRazorpay(o); } catch (e) { console.error(e); }
    writeJSON(ORDERS, all);
    if (!ok) return send(res, 402, { error: 'We could not find a successful payment for this order. If money was taken, message us on WhatsApp with this Order ID.' });
    return send(res, 200, { ok: true, receipt: o.receipt, product_name: o.product_name, file_id: o.file_id, ...dlLinks(o) });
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
    if (['paid', 'in_progress', 'delivered', 'created'].includes(b.status)) { if (b.status === 'paid' && o.file_id) markPaid(o, o.payment_id || 'manual'); else o.status = b.status; }
    writeJSON(ORDERS, all); return send(res, 200, { ok: true });
  }
  if (p === '/api/admin/files' && req.method === 'GET') return send(res, 200, { files: files() });
  if (p === '/api/admin/files/create' && req.method === 'POST') {
    const b = await body(req); const title = clean(b.title, 100); const price = Math.round(+b.price);
    if (title.length < 2) return send(res, 400, { error: 'Enter a title.' });
    if (!(price >= 1 && price <= 500000)) return send(res, 400, { error: 'Enter a price in rupees (1 or more).' });
    const all = files(); let id = slug(b.id || title); while (all.some(f => f.id === id)) id += '-2';
    all.push({ id, title, title_te: clean(b.title_te, 100), desc: clean(b.desc, 400), price, access_hours: Math.max(1, Math.min(8760, Math.round(+b.access_hours) || 24)), filename: '', mime: '', size: 0, active: false, created_at: new Date().toISOString() });
    writeJSON(FILES, all); return send(res, 200, { id });
  }
  if (p === '/api/admin/files/chunk' && req.method === 'POST') {
    const id = url.searchParams.get('id'), i = +url.searchParams.get('i'); if (!fileById(id)) return send(res, 404, { error: 'No such file' });
    const buf = await rawBody(req, 900 * 1024); const part = path.join(FDIR, id + '.part');
    if (i === 0) fs.writeFileSync(part, buf); else fs.appendFileSync(part, buf);
    return send(res, 200, { ok: true, bytes: fs.statSync(part).size });
  }
  if (p === '/api/admin/files/finish' && req.method === 'POST') {
    const b = await body(req); const all = files(); const f = all.find(x => x.id === b.id); const part = path.join(FDIR, b.id + '.part');
    if (!f || !fs.existsSync(part)) return send(res, 404, { error: 'Upload not found' });
    const size = fs.statSync(part).size; if (size !== +b.size) return send(res, 400, { error: `Upload incomplete (${size} of ${b.size} bytes). Try again.` });
    fs.renameSync(part, path.join(FDIR, f.id + '.bin'));
    const name = clean(b.filename, 120) || 'file';
    Object.assign(f, { filename: name, size, mime: /\.html?$/i.test(name) ? 'text/html; charset=utf-8' : (clean(b.mime, 80) || 'application/octet-stream'), active: true, uploaded_at: new Date().toISOString(),
      sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(FDIR, f.id + '.bin'))).digest('hex') });
    writeJSON(FILES, all); return send(res, 200, { ok: true, file: f });
  }
  if (p === '/api/admin/files/update' && req.method === 'POST') {
    const b = await body(req); const all = files(); const f = all.find(x => x.id === b.id); if (!f) return send(res, 404, { error: 'Not found' });
    if (b.price !== undefined) { const pr = Math.round(+b.price); if (pr >= 1) f.price = pr; }
    if (b.active !== undefined) f.active = !!b.active && !!f.size;
    if (b.access_hours !== undefined) f.access_hours = Math.max(1, Math.min(8760, Math.round(+b.access_hours) || 24));
    for (const k of ['title', 'title_te', 'desc']) if (b[k] !== undefined) f[k] = clean(b[k], k === 'desc' ? 400 : 100);
    writeJSON(FILES, all); return send(res, 200, { ok: true, file: f });
  }
  if (p === '/api/admin/order-recheck' && req.method === 'POST') {
    const b = await body(req); const all = readJSON(ORDERS, []); const o = all.find(x => x.receipt === b.receipt); if (!o) return send(res, 404, { error: 'Not found' });
    let ok = false; try { ok = await confirmWithRazorpay(o); } catch (e) { return send(res, 400, { error: e.message }); }
    writeJSON(ORDERS, all); return send(res, 200, { ok, status: o.status, ...dlLinks(o) });
  }
  return send(res, 404, { error: 'Not found' });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let f = decodeURIComponent(url.pathname);
    if (/^\/tool\/[a-z0-9-]+\/?$/.test(f)) f = '/tool.html';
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
