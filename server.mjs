// Ziqrax – work, document & tender tracking. Node 22, built-in SQLite, no other dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const PORT = +process.env.PORT || 8080;
const DATA = process.env.DATA_DIR || '/data';
const PUB = path.join(path.dirname(new URL(import.meta.url).pathname), 'public');
const UP = path.join(DATA, 'uploads');
fs.mkdirSync(UP, { recursive: true });

const db = new DatabaseSync(path.join(DATA, 'ziqrax.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS orgs(id INTEGER PRIMARY KEY, name TEXT, plan TEXT DEFAULT 'basic', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, org_id INT REFERENCES orgs(id), name TEXT, phone TEXT UNIQUE, email TEXT, role TEXT, designation TEXT, dept_id INT, pw TEXT, active INT DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INT, expires INT);
CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY, org_id INT, name TEXT, location TEXT, status TEXT DEFAULT 'active', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS depts(id INTEGER PRIMARY KEY, org_id INT, project_id INT, name TEXT, block TEXT, floor TEXT, head_id INT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY, org_id INT, project_id INT, dept_id INT, title TEXT, description TEXT, priority TEXT DEFAULT 'normal', due_date TEXT,
  status TEXT, created_by INT, assignee_id INT, holder_id INT, reviewer_id INT, submitted_by INT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, done_at TEXT);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, org_id INT, task_id INT, user_id INT, action TEXT, to_id INT, remarks TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, org_id INT, kind TEXT, ref_id INT, event_id INT, name TEXT, size INT, mime TEXT, uploaded_by INT, vendor TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY, org_id INT, user_id INT, name TEXT, size INT, mime TEXT, created_at INT);
CREATE TABLE IF NOT EXISTS companies(id INTEGER PRIMARY KEY, org_id INT, name TEXT, contact TEXT, phone TEXT, email TEXT, gst TEXT, category TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS tenders(id INTEGER PRIMARY KEY, org_id INT, project_id INT, dept_id INT, task_id INT, title TEXT, scope TEXT, last_date TEXT, status TEXT DEFAULT 'open', created_by INT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS invites(id INTEGER PRIMARY KEY, org_id INT, tender_id INT, company_id INT, token TEXT UNIQUE, invited_at TEXT DEFAULT CURRENT_TIMESTAMP, viewed_at TEXT);
CREATE TABLE IF NOT EXISTS quotes(id INTEGER PRIMARY KEY, org_id INT, tender_id INT, company_id INT, amount REAL, gst_pct REAL DEFAULT 18, validity TEXT, delivery TEXT, remarks TEXT, status TEXT DEFAULT 'received', source TEXT, created_by INT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS pos(id INTEGER PRIMARY KEY, org_id INT, po_no TEXT, tender_id INT, quote_id INT, company_id INT, amount REAL, gst_pct REAL, total REAL, status TEXT DEFAULT 'issued', progress INT DEFAULT 0, issued_by INT, issued_at TEXT DEFAULT CURRENT_TIMESTAMP, remarks TEXT);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, org_id INT, po_id INT, kind TEXT, amount REAL, paid_on TEXT, ref TEXT, remarks TEXT, created_by INT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY, org_id INT, user_id INT, text TEXT, link TEXT, read INT DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_tasks ON tasks(org_id, holder_id, status);
CREATE INDEX IF NOT EXISTS ix_events ON events(task_id);
CREATE INDEX IF NOT EXISTS ix_files ON files(kind, ref_id);
CREATE INDEX IF NOT EXISTS ix_notes ON notes(user_id, read);`);

const q = (sql, ...a) => db.prepare(sql).all(...a);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);
const now = () => new Date().toISOString();

// ---- roles
const ROLES = { admin: 'Admin', dean: 'Dean', gm: 'General Manager', manager: 'Department Head', staff: 'Staff / Engineer', accounts: 'Accounts' };
const TOP = ['admin', 'dean', 'gm'];
const canAssign = (u) => [...TOP, 'manager'].includes(u.role);
const canTender = (u) => [...TOP, 'manager'].includes(u.role);
const canApproveQuote = (u) => TOP.includes(u.role);
const canPay = (u) => [...TOP, 'accounts'].includes(u.role);
const PLAN_USERS = { basic: 2, standard: 25, pro: 100000 };

// ---- passwords & sessions
const hashPw = (pw) => { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + crypto.scryptSync(pw, s, 32).toString('hex'); };
const checkPw = (pw, h) => { try { const [s, k] = h.split(':'); return crypto.timingSafeEqual(crypto.scryptSync(pw, Buffer.from(s, 'hex'), 32), Buffer.from(k, 'hex')); } catch { return false; } };
const newPw = () => crypto.randomBytes(5).toString('base64url').replace(/[-_]/g, 'x').slice(0, 7) + Math.floor(Math.random() * 90 + 10);
function auth(req) {
  const m = (req.headers.cookie || '').match(/zx=([a-f0-9]{48})/); const t = m?.[1] || (req.headers.authorization || '').replace('Bearer ', '');
  if (!t) return null; const s = one('SELECT * FROM sessions WHERE token=?', t); if (!s || s.expires < Date.now()) return null;
  const u = one('SELECT u.*, o.name org_name, o.plan FROM users u JOIN orgs o ON o.id=u.org_id WHERE u.id=? AND u.active=1', s.user_id); return u || null;
}
const pubUser = (u) => u && ({ id: u.id, name: u.name, phone: u.phone, email: u.email, role: u.role, role_name: ROLES[u.role], designation: u.designation, dept_id: u.dept_id, active: u.active });

// ---- http helpers
const send = (res, code, obj, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...h }); res.end(JSON.stringify(obj)); };
class E extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const fail = (code, msg) => { throw new E(code, msg); };
const body = (req) => new Promise((ok, no) => { let d = ''; req.on('data', c => { d += c; if (d.length > 2e5) { no(new E(413, 'Too large')); req.destroy(); } }); req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch { no(new E(400, 'Bad request')); } }); });
const raw = (req, max) => new Promise((ok, no) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { no(new E(413, 'Piece too large')); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); });
const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const num = (v) => { const x = Number(String(v ?? '').replace(/[,₹\s]/g, '')); return Number.isFinite(x) ? x : NaN; };
const phoneOf = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const hits = new Map();
const limited = (req, key, max) => { const ip = (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress; const k = key + ip, t = Date.now(); const a = (hits.get(k) || []).filter(x => t - x < 60000); a.push(t); hits.set(k, a); return a.length > max; };

function notify(org, userId, text, link) { if (userId) run('INSERT INTO notes(org_id,user_id,text,link) VALUES(?,?,?,?)', org, userId, s(text, 300), link || ''); }
const uname = (id) => one('SELECT name FROM users WHERE id=?', id)?.name || '—';

// attach previously uploaded files (by upload id) to an object
function attach(u, ids, kind, refId, eventId, vendor) {
  for (const id of (Array.isArray(ids) ? ids : []).slice(0, 20)) {
    const up = one('SELECT * FROM uploads WHERE id=? AND org_id=?', s(id, 40), u.org_id); if (!up) continue;
    const r = run('INSERT INTO files(org_id,kind,ref_id,event_id,name,size,mime,uploaded_by,vendor) VALUES(?,?,?,?,?,?,?,?,?)', u.org_id, kind, refId, eventId || null, up.name, up.size, up.mime, u.user_id ?? u.id, vendor || null);
    fs.renameSync(path.join(UP, up.id + '.part'), path.join(UP, 'f' + r.lastInsertRowid));
    run('DELETE FROM uploads WHERE id=?', up.id);
  }
}
const filesOf = (kind, id) => q('SELECT f.id,f.name,f.size,f.mime,f.event_id,f.vendor,f.created_at,u.name by_name FROM files f LEFT JOIN users u ON u.id=f.uploaded_by WHERE f.kind=? AND f.ref_id=? ORDER BY f.id', kind, id);

// ---- task visibility & workflow
const seesAll = (u) => TOP.includes(u.role);
function taskFor(u, id) {
  const t = one('SELECT * FROM tasks WHERE id=? AND org_id=?', id, u.org_id); if (!t) fail(404, 'Task not found');
  if (seesAll(u)) return t;
  const involved = t.created_by === u.id || t.holder_id === u.id || t.assignee_id === u.id || t.reviewer_id === u.id || one('SELECT 1 x FROM events WHERE task_id=? AND (user_id=? OR to_id=?)', id, u.id, u.id);
  if (involved || (u.role === 'manager' && u.dept_id && t.dept_id === u.dept_id)) return t;
  fail(403, 'You do not have access to this task');
}
function taskView(t) {
  const n = (id) => id ? { id, name: uname(id) } : null;
  return { ...t, creator: n(t.created_by), assignee: n(t.assignee_id), holder: n(t.holder_id), reviewer: n(t.reviewer_id),
    project: one('SELECT id,name FROM projects WHERE id=?', t.project_id) || null, dept: one('SELECT id,name,block,floor FROM depts WHERE id=?', t.dept_id) || null };
}
const STATUS = { assigned: 'Assigned – not started', in_progress: 'In progress', under_review: 'Waiting for approval', correction: 'Correction needed', completed: 'Completed', cancelled: 'Cancelled' };
function addEvent(u, t, action, to, remarks, fileIds) {
  const r = run('INSERT INTO events(org_id,task_id,user_id,action,to_id,remarks) VALUES(?,?,?,?,?,?)', u.org_id, t.id, u.id, action, to || null, s(remarks, 3000));
  attach(u, fileIds, 'task', t.id, r.lastInsertRowid);
  run('UPDATE tasks SET updated_at=? WHERE id=?', now(), t.id);
  return r.lastInsertRowid;
}
function userIn(u, id) { const x = one('SELECT * FROM users WHERE id=? AND org_id=? AND active=1', id, u.org_id); if (!x) fail(400, 'Choose a valid person'); return x; }

function taskAction(u, t, b) {
  const a = b.action, remarks = s(b.remarks, 3000), files = b.files;
  const isHolder = t.holder_id === u.id, boss = seesAll(u) || t.created_by === u.id;
  const link = `#/task/${t.id}`;
  switch (a) {
    case 'accept':
      if (!isHolder || !['assigned', 'correction'].includes(t.status)) fail(400, 'You cannot start this task now');
      run('UPDATE tasks SET status=? WHERE id=?', 'in_progress', t.id); addEvent(u, t, 'accepted', null, remarks, files);
      notify(u.org_id, t.created_by !== u.id && t.created_by, `${u.name} started: ${t.title}`, link); break;
    case 'forward': {
      if (!isHolder && !boss) fail(403, 'Only the person holding this task can forward it');
      if (['completed', 'cancelled'].includes(t.status)) fail(400, 'Task is closed');
      const to = userIn(u, +b.to); if (to.id === t.holder_id) fail(400, 'Already with this person');
      run('UPDATE tasks SET holder_id=?, status=? WHERE id=?', to.id, 'assigned', t.id); addEvent(u, t, 'forwarded', to.id, remarks, files);
      notify(u.org_id, to.id, `${u.name} forwarded to you: ${t.title}`, link); break; }
    case 'submit': {
      if (!isHolder || !['in_progress', 'assigned', 'correction'].includes(t.status)) fail(400, 'You cannot submit this task now');
      const rev = t.reviewer_id || t.created_by;
      if (rev === u.id) { run('UPDATE tasks SET status=?, done_at=? WHERE id=?', 'completed', now(), t.id); addEvent(u, t, 'completed', null, remarks, files); break; }
      run('UPDATE tasks SET status=?, holder_id=?, submitted_by=? WHERE id=?', 'under_review', rev, u.id, t.id); addEvent(u, t, 'submitted', rev, remarks, files);
      notify(u.org_id, rev, `${u.name} submitted for your approval: ${t.title}`, link); break; }
    case 'approve':
      if (t.status !== 'under_review' || (!isHolder && !seesAll(u))) fail(400, 'Nothing to approve');
      run('UPDATE tasks SET status=?, done_at=?, holder_id=? WHERE id=?', 'completed', now(), t.submitted_by || t.holder_id, t.id); addEvent(u, t, 'approved', t.submitted_by, remarks, files);
      notify(u.org_id, t.submitted_by, `✓ Approved: ${t.title}`, link); break;
    case 'correction':
      if (t.status !== 'under_review' || (!isHolder && !seesAll(u))) fail(400, 'Nothing to send back');
      if (!remarks) fail(400, 'Please write remarks: what must be corrected');
      run('UPDATE tasks SET status=?, holder_id=? WHERE id=?', 'correction', t.submitted_by, t.id); addEvent(u, t, 'correction', t.submitted_by, remarks, files);
      notify(u.org_id, t.submitted_by, `Correction needed: ${t.title} – ${remarks.slice(0, 80)}`, link); break;
    case 'comment':
      if (!remarks && !(files || []).length) fail(400, 'Write a remark or attach a document');
      addEvent(u, t, 'comment', null, remarks, files);
      for (const id of new Set([t.holder_id, t.created_by, t.reviewer_id])) if (id && id !== u.id) notify(u.org_id, id, `${u.name} added a note: ${t.title}`, link);
      break;
    case 'reassign': {
      if (!boss) fail(403, 'Only management or the creator can reassign');
      const to = userIn(u, +b.to);
      run('UPDATE tasks SET holder_id=?, assignee_id=?, status=? WHERE id=?', to.id, to.id, 'assigned', t.id); addEvent(u, t, 'reassigned', to.id, remarks, files);
      notify(u.org_id, to.id, `${u.name} assigned to you: ${t.title}`, link); break; }
    case 'reopen':
      if (!boss || !['completed', 'cancelled'].includes(t.status)) fail(400, 'Cannot reopen');
      run('UPDATE tasks SET status=?, done_at=NULL, holder_id=? WHERE id=?', 'correction', t.submitted_by || t.assignee_id, t.id); addEvent(u, t, 'reopened', t.submitted_by || t.assignee_id, remarks, files);
      notify(u.org_id, t.submitted_by || t.assignee_id, `Reopened: ${t.title}`, link); break;
    case 'cancel':
      if (!boss) fail(403, 'Only management or the creator can cancel');
      run('UPDATE tasks SET status=? WHERE id=?', 'cancelled', t.id); addEvent(u, t, 'cancelled', null, remarks, files); break;
    default: fail(400, 'Unknown action');
  }
}

// ---- tenders & purchase
const money = (x) => Math.round(x * 100) / 100;
function tenderView(u, t) {
  const quotes = q(`SELECT q.*, c.name company, c.phone company_phone FROM quotes q JOIN companies c ON c.id=q.company_id WHERE q.tender_id=? ORDER BY q.amount*(1+q.gst_pct/100)`, t.id)
    .map(x => ({ ...x, total: money(x.amount * (1 + x.gst_pct / 100)), files: filesOf('quote', x.id) }));
  const invites = q('SELECT i.id,i.token,i.invited_at,i.viewed_at,c.id company_id,c.name,c.phone FROM invites i JOIN companies c ON c.id=i.company_id WHERE i.tender_id=? ORDER BY i.id', t.id)
    .map(i => ({ ...i, quoted: quotes.some(x => x.company_id === i.company_id) }));
  const po = one("SELECT * FROM pos WHERE tender_id=? AND status!='cancelled' ORDER BY id DESC", t.id);
  return { ...t, creator: uname(t.created_by), project: one('SELECT id,name FROM projects WHERE id=?', t.project_id) || null, dept: one('SELECT id,name,block,floor FROM depts WHERE id=?', t.dept_id) || null,
    files: filesOf('tender', t.id), quotes, invites, po: po ? poView(po) : null };
}
function poView(p) {
  const paid = one('SELECT COALESCE(SUM(amount),0) v FROM payments WHERE po_id=?', p.id).v;
  return { ...p, company: one('SELECT id,name,phone,gst FROM companies WHERE id=?', p.company_id), tender: one('SELECT id,title,dept_id,project_id FROM tenders WHERE id=?', p.tender_id),
    paid: money(paid), balance: money(p.total - paid), payments: q('SELECT p.*, u.name by_name FROM payments p LEFT JOIN users u ON u.id=p.created_by WHERE po_id=? ORDER BY paid_on, id', p.id), files: filesOf('po', p.id) };
}

// ---- API
async function api(req, res, url) {
  const p = url.pathname, M = req.method;
  const cookie = (t, age) => ({ 'Set-Cookie': `zx=${t}; Path=/; HttpOnly; SameSite=Lax${process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}; Max-Age=${age}` });

  // public
  if (p === '/api/signup' && M === 'POST') {
    if (limited(req, 'su', 5)) fail(429, 'Too many tries, wait a minute');
    const b = await body(req); const name = s(b.name, 80), org = s(b.org, 100), phone = phoneOf(b.phone), pw = String(b.password || '');
    if (name.length < 2 || org.length < 2) fail(400, 'Enter your name and organisation name');
    if (!/^[6-9]\d{9}$/.test(phone)) fail(400, 'Enter a valid 10-digit mobile number');
    if (pw.length < 6) fail(400, 'Password must be at least 6 characters');
    if (one('SELECT 1 x FROM users WHERE phone=?', phone)) fail(400, 'This mobile number already has an account. Please log in.');
    const o = run('INSERT INTO orgs(name,plan) VALUES(?,?)', org, 'basic').lastInsertRowid;
    const u = run('INSERT INTO users(org_id,name,phone,role,designation,pw) VALUES(?,?,?,?,?,?)', o, name, phone, 'admin', 'Admin', hashPw(pw)).lastInsertRowid;
    const t = crypto.randomBytes(24).toString('hex'); run('INSERT INTO sessions VALUES(?,?,?)', t, u, Date.now() + 30 * 864e5);
    return send(res, 200, { ok: true }, cookie(t, 30 * 86400));
  }
  if (p === '/api/login' && M === 'POST') {
    if (limited(req, 'li', 10)) fail(429, 'Too many tries, wait a minute');
    const b = await body(req); const u = one('SELECT * FROM users WHERE phone=? AND active=1', phoneOf(b.phone));
    if (!u || !checkPw(String(b.password || ''), u.pw)) fail(401, 'Wrong mobile number or password');
    const t = crypto.randomBytes(24).toString('hex'); run('INSERT INTO sessions VALUES(?,?,?)', t, u.id, Date.now() + 30 * 864e5);
    return send(res, 200, { ok: true }, cookie(t, 30 * 86400));
  }
  if (p === '/api/logout' && M === 'POST') { const m = (req.headers.cookie || '').match(/zx=([a-f0-9]{48})/); if (m) run('DELETE FROM sessions WHERE token=?', m[1]); return send(res, 200, { ok: true }, cookie('', 0)); }

  // vendor quote link (no login)
  const vm = p.match(/^\/api\/v\/([a-f0-9]{32})(\/quote|\/upload|\/file\/(\d+))?$/);
  if (vm) {
    const inv = one('SELECT * FROM invites WHERE token=?', vm[1]); if (!inv) fail(404, 'This link is not valid');
    const t = one('SELECT * FROM tenders WHERE id=?', inv.tender_id), c = one('SELECT * FROM companies WHERE id=?', inv.company_id), org = one('SELECT name FROM orgs WHERE id=?', t.org_id);
    if (vm[3]) { const f = one("SELECT * FROM files WHERE id=? AND kind='tender' AND ref_id=?", +vm[3], t.id); if (!f) fail(404, 'File not found'); return sendFile(res, f, false); }
    if (!vm[2] && M === 'GET') {
      if (!inv.viewed_at) run('UPDATE invites SET viewed_at=? WHERE id=?', now(), inv.id);
      const mine = one('SELECT amount,gst_pct,validity,delivery,remarks,created_at FROM quotes WHERE tender_id=? AND company_id=? ORDER BY id DESC', t.id, c.id);
      return send(res, 200, { org: org.name, company: c.name, tender: { title: t.title, scope: t.scope, last_date: t.last_date, status: t.status, dept: one('SELECT name,block,floor FROM depts WHERE id=?', t.dept_id) || null },
        files: filesOf('tender', t.id).map(f => ({ id: f.id, name: f.name, size: f.size })), quote: mine || null });
    }
    if (vm[2] === '/upload' && M === 'POST') { if (limited(req, 'vu', 60)) fail(429, 'Slow down'); return upload(req, res, url, { org_id: t.org_id, id: null }); }
    if (vm[2] === '/quote' && M === 'POST') {
      if (t.status !== 'open') fail(400, 'This tender is closed');
      if (t.last_date && new Date(t.last_date + 'T23:59:59+05:30') < new Date()) fail(400, 'Last date for quotes is over');
      const b = await body(req); const amount = num(b.amount), gst = num(b.gst_pct ?? 18);
      if (!(amount > 0)) fail(400, 'Enter the quoted amount (without GST)'); if (!(gst >= 0 && gst <= 40)) fail(400, 'Check the GST %');
      const r = run('INSERT INTO quotes(org_id,tender_id,company_id,amount,gst_pct,validity,delivery,remarks,source) VALUES(?,?,?,?,?,?,?,?,?)', t.org_id, t.id, c.id, amount, gst, s(b.validity, 60), s(b.delivery, 100), s(b.remarks, 1500), 'vendor link');
      attach({ org_id: t.org_id, id: null, user_id: null }, b.files, 'quote', r.lastInsertRowid, null, c.name);
      notify(t.org_id, t.created_by, `New quote from ${c.name}: ₹${amount.toLocaleString('en-IN')} – ${t.title}`, `#/tender/${t.id}`);
      return send(res, 200, { ok: true });
    }
  }

  // everything below needs login
  const u = auth(req); if (!u) fail(401, 'Please log in');
  const O = u.org_id;

  if (p === '/api/me' && M === 'GET') {
    return send(res, 200, { user: pubUser(u), org: { id: O, name: u.org_name, plan: u.plan }, roles: ROLES, statuses: STATUS,
      can: { assign: canAssign(u), tender: canTender(u), approveQuote: canApproveQuote(u), pay: canPay(u), admin: u.role === 'admin' },
      unread: one('SELECT COUNT(*) n FROM notes WHERE user_id=? AND read=0', u.id).n });
  }
  if (p === '/api/password' && M === 'POST') {
    const b = await body(req); if (!checkPw(String(b.old || ''), u.pw)) fail(400, 'Current password is wrong');
    if (String(b.new || '').length < 6) fail(400, 'New password must be at least 6 characters');
    run('UPDATE users SET pw=? WHERE id=?', hashPw(String(b.new)), u.id); return send(res, 200, { ok: true });
  }
  if (p === '/api/lookups' && M === 'GET') {
    return send(res, 200, { users: q('SELECT id,name,role,designation,dept_id,phone FROM users WHERE org_id=? AND active=1 ORDER BY name', O).map(x => ({ ...x, role_name: ROLES[x.role] })),
      projects: q('SELECT * FROM projects WHERE org_id=? ORDER BY id DESC', O), depts: q('SELECT * FROM depts WHERE org_id=? ORDER BY project_id, floor, name', O),
      companies: q('SELECT * FROM companies WHERE org_id=? ORDER BY name', O) });
  }

  // dashboard
  if (p === '/api/dashboard' && M === 'GET') {
    const mine = (st) => one(`SELECT COUNT(*) n FROM tasks WHERE org_id=? AND holder_id=? AND status IN (${st})`, O, u.id).n;
    const today = new Date().toISOString().slice(0, 10);
    const scope = seesAll(u) ? '' : ` AND (holder_id=${u.id} OR created_by=${u.id} OR assignee_id=${u.id}${u.role === 'manager' && u.dept_id ? ` OR dept_id=${+u.dept_id}` : ''})`;
    return send(res, 200, {
      my_todo: mine("'assigned','in_progress','correction'"), my_review: mine("'under_review'"), my_correction: mine("'correction'"),
      overdue: one(`SELECT COUNT(*) n FROM tasks WHERE org_id=? AND status NOT IN ('completed','cancelled') AND due_date<?${scope}`, O, today).n,
      open_tasks: one(`SELECT COUNT(*) n FROM tasks WHERE org_id=? AND status NOT IN ('completed','cancelled')${scope}`, O).n,
      done_tasks: one(`SELECT COUNT(*) n FROM tasks WHERE org_id=? AND status='completed'${scope}`, O).n,
      open_tenders: one("SELECT COUNT(*) n FROM tenders WHERE org_id=? AND status='open'", O).n,
      quotes: one('SELECT COUNT(*) n FROM quotes WHERE org_id=?', O).n,
      pos: one("SELECT COUNT(*) n FROM pos WHERE org_id=? AND status!='cancelled'", O).n,
      po_value: money(one("SELECT COALESCE(SUM(total),0) v FROM pos WHERE org_id=? AND status!='cancelled'", O).v),
      paid: money(one("SELECT COALESCE(SUM(pm.amount),0) v FROM payments pm JOIN pos ON pos.id=pm.po_id WHERE pm.org_id=? AND pos.status!='cancelled'", O).v),
      recent: q(`SELECT e.*, t.title, u.name who FROM events e JOIN tasks t ON t.id=e.task_id JOIN users u ON u.id=e.user_id WHERE e.org_id=?${seesAll(u) ? '' : ` AND (t.holder_id=${u.id} OR t.created_by=${u.id} OR e.user_id=${u.id} OR e.to_id=${u.id})`} ORDER BY e.id DESC LIMIT 12`, O).map(e => ({ ...e, to: e.to_id ? uname(e.to_id) : null })),
      by_dept: seesAll(u) ? q(`SELECT d.id, d.name, d.floor, SUM(t.status NOT IN ('completed','cancelled')) open, SUM(t.status='completed') done FROM depts d LEFT JOIN tasks t ON t.dept_id=d.id WHERE d.org_id=? GROUP BY d.id ORDER BY open DESC, d.name LIMIT 12`, O) : [],
    });
  }

  // notifications
  if (p === '/api/notes' && M === 'GET') return send(res, 200, { notes: q('SELECT * FROM notes WHERE user_id=? ORDER BY id DESC LIMIT 60', u.id) });
  if (p === '/api/notes/read' && M === 'POST') { run('UPDATE notes SET read=1 WHERE user_id=?', u.id); return send(res, 200, { ok: true }); }

  // uploads (pieces < 1 MB) and downloads
  if (p === '/api/upload' && M === 'POST') return upload(req, res, url, u);
  const fm = p.match(/^\/api\/file\/(\d+)$/);
  if (fm && M === 'GET') {
    const f = one('SELECT * FROM files WHERE id=? AND org_id=?', +fm[1], O); if (!f) fail(404, 'File not found');
    if (f.kind === 'task') taskFor(u, f.ref_id);
    return sendFile(res, f, url.searchParams.get('view') === '1');
  }

  // users / people
  if (p === '/api/users' && M === 'GET') return send(res, 200, { users: q('SELECT * FROM users WHERE org_id=? ORDER BY active DESC, name', O).map(pubUser), plan: u.plan, limit: PLAN_USERS[u.plan] || 2 });
  if (p === '/api/users' && M === 'POST') {
    if (u.role !== 'admin') fail(403, 'Only Admin can add people');
    const b = await body(req); const ph = phoneOf(b.phone), role = ROLES[b.role] ? b.role : 'staff';
    if (s(b.name).length < 2) fail(400, 'Enter the name'); if (!/^[6-9]\d{9}$/.test(ph)) fail(400, 'Enter a valid 10-digit mobile number');
    if (one('SELECT 1 x FROM users WHERE phone=?', ph)) fail(400, 'This mobile number is already used');
    const lim = PLAN_USERS[u.plan] || 2; if (one('SELECT COUNT(*) n FROM users WHERE org_id=? AND active=1', O).n >= lim) fail(400, `Your plan allows ${lim} users. Upgrade to add more.`);
    const pw = newPw();
    const id = run('INSERT INTO users(org_id,name,phone,email,role,designation,dept_id,pw) VALUES(?,?,?,?,?,?,?,?)', O, s(b.name, 80), ph, s(b.email, 100), role, s(b.designation, 80) || ROLES[role], +b.dept_id || null, hashPw(pw)).lastInsertRowid;
    return send(res, 200, { ok: true, id, password: pw });
  }
  const um = p.match(/^\/api\/users\/(\d+)$/);
  if (um && M === 'POST') {
    if (u.role !== 'admin') fail(403, 'Only Admin can change people');
    const x = one('SELECT * FROM users WHERE id=? AND org_id=?', +um[1], O); if (!x) fail(404, 'Not found');
    const b = await body(req); let pw = null;
    if (b.reset_password) { pw = newPw(); run('UPDATE users SET pw=? WHERE id=?', hashPw(pw), x.id); run('DELETE FROM sessions WHERE user_id=?', x.id); }
    if (b.active !== undefined) { if (x.id === u.id) fail(400, 'You cannot deactivate yourself'); run('UPDATE users SET active=? WHERE id=?', b.active ? 1 : 0, x.id); if (!b.active) run('DELETE FROM sessions WHERE user_id=?', x.id); }
    if (b.name) run('UPDATE users SET name=?, designation=?, role=?, dept_id=?, email=? WHERE id=?', s(b.name, 80), s(b.designation, 80), ROLES[b.role] && !(x.id === u.id && b.role !== 'admin') ? b.role : x.role, +b.dept_id || null, s(b.email, 100), x.id);
    return send(res, 200, { ok: true, password: pw });
  }
  if (p === '/api/org' && M === 'POST') { if (u.role !== 'admin') fail(403, 'Only Admin'); const b = await body(req); if (s(b.name).length < 2) fail(400, 'Enter a name'); run('UPDATE orgs SET name=? WHERE id=?', s(b.name, 100), O); return send(res, 200, { ok: true }); }

  // projects & departments
  if (p === '/api/projects' && M === 'POST') {
    if (!TOP.includes(u.role)) fail(403, 'Only Admin, Dean or GM can add projects');
    const b = await body(req); if (s(b.name).length < 2) fail(400, 'Enter the project name');
    if (u.plan === 'basic' && one('SELECT COUNT(*) n FROM projects WHERE org_id=?', O).n >= 1 && !b.id) fail(400, 'Basic plan allows 1 project. Upgrade for more.');
    if (b.id) run('UPDATE projects SET name=?, location=?, status=? WHERE id=? AND org_id=?', s(b.name, 120), s(b.location, 160), b.status === 'closed' ? 'closed' : 'active', +b.id, O);
    else run('INSERT INTO projects(org_id,name,location) VALUES(?,?,?)', O, s(b.name, 120), s(b.location, 160));
    return send(res, 200, { ok: true });
  }
  if (p === '/api/depts' && M === 'POST') {
    if (!TOP.includes(u.role)) fail(403, 'Only Admin, Dean or GM can add departments');
    const b = await body(req); if (s(b.name).length < 2) fail(400, 'Enter the department name');
    if (!one('SELECT 1 x FROM projects WHERE id=? AND org_id=?', +b.project_id, O)) fail(400, 'Choose a project');
    if (b.id) run('UPDATE depts SET name=?, block=?, floor=?, head_id=?, project_id=? WHERE id=? AND org_id=?', s(b.name, 100), s(b.block, 60), s(b.floor, 60), +b.head_id || null, +b.project_id, +b.id, O);
    else run('INSERT INTO depts(org_id,project_id,name,block,floor,head_id) VALUES(?,?,?,?,?,?)', O, +b.project_id, s(b.name, 100), s(b.block, 60), s(b.floor, 60), +b.head_id || null);
    return send(res, 200, { ok: true });
  }

  // tasks
  if (p === '/api/tasks' && M === 'GET') {
    const v = url.searchParams.get('view') || 'mine', w = ['t.org_id=?'], a = [O];
    if (v === 'mine') { w.push("t.holder_id=? AND t.status IN ('assigned','in_progress','correction','under_review')"); a.push(u.id); }
    else if (v === 'created') { w.push('t.created_by=?'); a.push(u.id); }
    else if (v === 'done') { w.push("t.status='completed'"); if (!seesAll(u)) { w.push('(t.holder_id=? OR t.created_by=? OR t.assignee_id=? OR t.submitted_by=?)'); a.push(u.id, u.id, u.id, u.id); } }
    else { w.push("t.status NOT IN ('completed','cancelled')"); if (!seesAll(u)) { w.push(`(t.holder_id=? OR t.created_by=? OR t.assignee_id=?${u.role === 'manager' && u.dept_id ? ' OR t.dept_id=' + (+u.dept_id) : ''})`); a.push(u.id, u.id, u.id); } }
    for (const [k, col] of [['dept', 't.dept_id'], ['project', 't.project_id']]) { const x = +url.searchParams.get(k); if (x) { w.push(col + '=?'); a.push(x); } }
    const st = url.searchParams.get('status'); if (st && STATUS[st]) { w.push('t.status=?'); a.push(st); }
    const rows = q(`SELECT t.*, h.name holder_name, d.name dept_name, d.floor dept_floor, (SELECT COUNT(*) FROM files f WHERE f.kind='task' AND f.ref_id=t.id) nfiles FROM tasks t LEFT JOIN users h ON h.id=t.holder_id LEFT JOIN depts d ON d.id=t.dept_id WHERE ${w.join(' AND ')} ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, COALESCE(t.due_date,'9999'), t.id DESC LIMIT 300`, ...a);
    return send(res, 200, { tasks: rows });
  }
  if (p === '/api/tasks' && M === 'POST') {
    if (!canAssign(u)) fail(403, 'Only Admin, Dean, GM or Department Heads can create tasks');
    const b = await body(req); if (s(b.title).length < 3) fail(400, 'Enter what has to be done');
    const to = userIn(u, +b.assignee_id), rev = b.reviewer_id ? userIn(u, +b.reviewer_id).id : u.id;
    const pr = ['urgent', 'high', 'normal', 'low'].includes(b.priority) ? b.priority : 'normal';
    const id = run('INSERT INTO tasks(org_id,project_id,dept_id,title,description,priority,due_date,status,created_by,assignee_id,holder_id,reviewer_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      O, +b.project_id || null, +b.dept_id || null, s(b.title, 200), s(b.description, 5000), pr, /^\d{4}-\d\d-\d\d$/.test(b.due_date) ? b.due_date : null, 'assigned', u.id, to.id, to.id, rev).lastInsertRowid;
    const t = one('SELECT * FROM tasks WHERE id=?', id); addEvent(u, t, 'created', to.id, s(b.description, 3000), b.files);
    notify(O, to.id !== u.id && to.id, `${u.name} assigned you: ${t.title}`, `#/task/${id}`);
    return send(res, 200, { ok: true, id });
  }
  const tm = p.match(/^\/api\/tasks\/(\d+)(\/action)?$/);
  if (tm) {
    const t = taskFor(u, +tm[1]);
    if (!tm[2] && M === 'GET') {
      const ev = q('SELECT e.*, u.name who, u.designation who_des FROM events e JOIN users u ON u.id=e.user_id WHERE e.task_id=? ORDER BY e.id', t.id).map(e => ({ ...e, to: e.to_id ? uname(e.to_id) : null }));
      const fl = filesOf('task', t.id); ev.forEach(e => e.files = fl.filter(f => f.event_id === e.id));
      const tenders = q('SELECT id,title,status FROM tenders WHERE task_id=?', t.id);
      return send(res, 200, { task: taskView(t), events: ev, files: fl, tenders, me: u.id });
    }
    if (tm[2] && M === 'POST') { const b = await body(req); taskAction(u, t, b); return send(res, 200, { ok: true, task: taskView(one('SELECT * FROM tasks WHERE id=?', t.id)) }); }
  }

  // companies (vendors)
  if (p === '/api/companies' && M === 'POST') {
    if (!canTender(u) && !canPay(u)) fail(403, 'Not allowed');
    const b = await body(req); if (s(b.name).length < 2) fail(400, 'Enter the company name');
    const ph = b.phone ? phoneOf(b.phone) : ''; if (ph && !/^[6-9]\d{9}$/.test(ph)) fail(400, 'Check the mobile number');
    if (b.id) run('UPDATE companies SET name=?, contact=?, phone=?, email=?, gst=?, category=? WHERE id=? AND org_id=?', s(b.name, 120), s(b.contact, 80), ph, s(b.email, 100), s(b.gst, 20).toUpperCase(), s(b.category, 80), +b.id, O);
    else { const id = run('INSERT INTO companies(org_id,name,contact,phone,email,gst,category) VALUES(?,?,?,?,?,?,?)', O, s(b.name, 120), s(b.contact, 80), ph, s(b.email, 100), s(b.gst, 20).toUpperCase(), s(b.category, 80)).lastInsertRowid; return send(res, 200, { ok: true, id }); }
    return send(res, 200, { ok: true });
  }

  // tenders
  if (p === '/api/tenders' && M === 'GET') {
    return send(res, 200, { tenders: q(`SELECT t.*, d.name dept_name, d.floor dept_floor, pr.name project_name, (SELECT COUNT(*) FROM quotes x WHERE x.tender_id=t.id) nquotes, (SELECT COUNT(*) FROM invites i WHERE i.tender_id=t.id) ninvites,
      (SELECT MIN(amount*(1+gst_pct/100)) FROM quotes x WHERE x.tender_id=t.id) lowest FROM tenders t LEFT JOIN depts d ON d.id=t.dept_id LEFT JOIN projects pr ON pr.id=t.project_id WHERE t.org_id=? ORDER BY t.status='open' DESC, t.id DESC`, O) });
  }
  if (p === '/api/tenders' && M === 'POST') {
    if (!canTender(u)) fail(403, 'Only Admin, Dean, GM or Department Heads can create tenders');
    const b = await body(req); if (s(b.title).length < 3) fail(400, 'Enter the tender title');
    if (!one('SELECT 1 x FROM depts WHERE id=? AND org_id=?', +b.dept_id, O)) fail(400, 'Choose the department this tender is for');
    const d = one('SELECT project_id FROM depts WHERE id=?', +b.dept_id);
    const id = run('INSERT INTO tenders(org_id,project_id,dept_id,task_id,title,scope,last_date,created_by) VALUES(?,?,?,?,?,?,?,?)', O, d.project_id, +b.dept_id, +b.task_id || null, s(b.title, 200), s(b.scope, 6000), /^\d{4}-\d\d-\d\d$/.test(b.last_date) ? b.last_date : null, u.id).lastInsertRowid;
    attach(u, b.files, 'tender', id);
    // copy design documents from the linked task, if asked
    if (b.task_id && b.copy_task_files) { const t = taskFor(u, +b.task_id); for (const f of filesOf('task', t.id)) { const n = run('INSERT INTO files(org_id,kind,ref_id,name,size,mime,uploaded_by) VALUES(?,?,?,?,?,?,?)', O, 'tender', id, f.name, f.size, f.mime, u.id).lastInsertRowid; fs.copyFileSync(path.join(UP, 'f' + f.id), path.join(UP, 'f' + n)); } }
    return send(res, 200, { ok: true, id });
  }
  const trm = p.match(/^\/api\/tenders\/(\d+)(\/(invite|quote|award|status|files))?$/);
  if (trm) {
    const t = one('SELECT * FROM tenders WHERE id=? AND org_id=?', +trm[1], O); if (!t) fail(404, 'Tender not found');
    const op = trm[3];
    if (!op && M === 'GET') return send(res, 200, { tender: tenderView(u, t) });
    const b = M === 'POST' ? await body(req) : {};
    if (op === 'invite') {
      if (!canTender(u)) fail(403, 'Not allowed');
      const out = [];
      for (const cid of (b.company_ids || []).slice(0, 100)) {
        const c = one('SELECT * FROM companies WHERE id=? AND org_id=?', +cid, O); if (!c) continue;
        let inv = one('SELECT * FROM invites WHERE tender_id=? AND company_id=?', t.id, c.id);
        if (!inv) { run('INSERT INTO invites(org_id,tender_id,company_id,token) VALUES(?,?,?,?)', O, t.id, c.id, crypto.randomBytes(16).toString('hex')); inv = one('SELECT * FROM invites WHERE tender_id=? AND company_id=?', t.id, c.id); }
        out.push({ company: c.name, phone: c.phone, token: inv.token });
      }
      return send(res, 200, { ok: true, invites: out });
    }
    if (op === 'quote') {
      if (!canTender(u) && !canPay(u)) fail(403, 'Not allowed');
      const c = one('SELECT * FROM companies WHERE id=? AND org_id=?', +b.company_id, O); if (!c) fail(400, 'Choose the company');
      const amount = num(b.amount), gst = num(b.gst_pct ?? 18); if (!(amount > 0)) fail(400, 'Enter the amount (without GST)'); if (!(gst >= 0 && gst <= 40)) fail(400, 'Check GST %');
      const id = run('INSERT INTO quotes(org_id,tender_id,company_id,amount,gst_pct,validity,delivery,remarks,source,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)', O, t.id, c.id, amount, gst, s(b.validity, 60), s(b.delivery, 100), s(b.remarks, 1500), 'entered by ' + u.name, u.id).lastInsertRowid;
      attach(u, b.files, 'quote', id); return send(res, 200, { ok: true, id });
    }
    if (op === 'award') {
      if (!canApproveQuote(u)) fail(403, 'Only Admin, Dean or GM can approve a quote');
      if (one("SELECT 1 x FROM pos WHERE tender_id=? AND status!='cancelled'", t.id)) fail(400, 'A purchase order already exists for this tender');
      const qt = one('SELECT * FROM quotes WHERE id=? AND tender_id=?', +b.quote_id, t.id); if (!qt) fail(400, 'Choose a quote');
      run("UPDATE quotes SET status=CASE WHEN id=? THEN 'approved' ELSE 'not selected' END WHERE tender_id=?", qt.id, t.id);
      run("UPDATE tenders SET status='awarded' WHERE id=?", t.id);
      const yr = new Date().getFullYear(), n = one('SELECT COUNT(*) n FROM pos WHERE org_id=? AND po_no LIKE ?', O, `PO-${yr}-%`).n + 1;
      const po = run('INSERT INTO pos(org_id,po_no,tender_id,quote_id,company_id,amount,gst_pct,total,issued_by,remarks) VALUES(?,?,?,?,?,?,?,?,?,?)', O, `PO-${yr}-${String(n).padStart(4, '0')}`, t.id, qt.id, qt.company_id, qt.amount, qt.gst_pct, money(qt.amount * (1 + qt.gst_pct / 100)), u.id, s(b.remarks, 1500)).lastInsertRowid;
      for (const a of q("SELECT id FROM users WHERE org_id=? AND role='accounts' AND active=1", O)) notify(O, a.id, `New PO issued: ${t.title}`, `#/po/${po}`);
      notify(O, t.created_by !== u.id && t.created_by, `Quote approved & PO issued: ${t.title}`, `#/po/${po}`);
      return send(res, 200, { ok: true, po_id: po });
    }
    if (op === 'status') { if (!canTender(u)) fail(403, 'Not allowed'); if (!['open', 'closed'].includes(b.status) || t.status === 'awarded') fail(400, 'Cannot change'); run('UPDATE tenders SET status=? WHERE id=?', b.status, t.id); return send(res, 200, { ok: true }); }
    if (op === 'files') { if (!canTender(u)) fail(403, 'Not allowed'); attach(u, b.files, 'tender', t.id); return send(res, 200, { ok: true }); }
  }

  // purchase orders & payments
  if (p === '/api/pos' && M === 'GET') return send(res, 200, { pos: q("SELECT * FROM pos WHERE org_id=? ORDER BY id DESC", O).map(poView) });
  const pm = p.match(/^\/api\/pos\/(\d+)(\/(pay|progress|cancel|files))?$/);
  if (pm) {
    const po = one('SELECT * FROM pos WHERE id=? AND org_id=?', +pm[1], O); if (!po) fail(404, 'PO not found');
    if (!pm[3] && M === 'GET') return send(res, 200, { po: poView(po), org: u.org_name });
    const b = await body(req);
    if (pm[3] === 'pay') {
      if (!canPay(u)) fail(403, 'Only Accounts or management can record payments');
      const amt = num(b.amount); const v = poView(po); if (!(amt > 0)) fail(400, 'Enter the amount paid'); if (amt > v.balance + 0.01) fail(400, `Balance is only ₹${v.balance.toLocaleString('en-IN')}`);
      const kind = ['advance', 'part', 'final'].includes(b.kind) ? b.kind : 'part';
      const id = run('INSERT INTO payments(org_id,po_id,kind,amount,paid_on,ref,remarks,created_by) VALUES(?,?,?,?,?,?,?,?)', O, po.id, kind, amt, /^\d{4}-\d\d-\d\d$/.test(b.paid_on) ? b.paid_on : now().slice(0, 10), s(b.ref, 80), s(b.remarks, 500), u.id).lastInsertRowid;
      attach(u, b.files, 'po', po.id); if (poView(po).balance <= 0.01) run("UPDATE pos SET status='paid' WHERE id=?", po.id);
      return send(res, 200, { ok: true, id });
    }
    if (pm[3] === 'progress') { if (!canTender(u) && !canPay(u)) fail(403, 'Not allowed'); const pr = Math.max(0, Math.min(100, Math.round(num(b.progress)))); run('UPDATE pos SET progress=? WHERE id=?', pr, po.id); attach(u, b.files, 'po', po.id); return send(res, 200, { ok: true }); }
    if (pm[3] === 'files') { attach(u, b.files, 'po', po.id); return send(res, 200, { ok: true }); }
    if (pm[3] === 'cancel') { if (!canApproveQuote(u)) fail(403, 'Not allowed'); if (one('SELECT 1 x FROM payments WHERE po_id=?', po.id)) fail(400, 'Payments exist – cannot cancel'); run("UPDATE pos SET status='cancelled' WHERE id=?", po.id); run("UPDATE tenders SET status='open' WHERE id=?", po.tender_id); run("UPDATE quotes SET status='received' WHERE tender_id=?", po.tender_id); return send(res, 200, { ok: true }); }
  }
  fail(404, 'Not found');
}

// chunked uploads: browser sends pieces of < 900 KB; last call has done=1. Returns an upload id to attach later.
async function upload(req, res, url, u) {
  const id = (url.searchParams.get('u') || '').replace(/[^a-z0-9]/g, '').slice(0, 30), i = +url.searchParams.get('i');
  if (id.length < 10) fail(400, 'Bad upload');
  const part = path.join(UP, id + '.part');
  if (url.searchParams.get('done') !== '1') {
    const buf = await raw(req, 900 * 1024);
    if (i === 0) fs.writeFileSync(part, buf); else { if (!fs.existsSync(part)) fail(400, 'Upload expired, try again'); if (fs.statSync(part).size + buf.length > 60e6) fail(413, 'File is larger than 60 MB'); fs.appendFileSync(part, buf); }
    return send(res, 200, { ok: true });
  }
  const size = +url.searchParams.get('size'); if (!fs.existsSync(part) || fs.statSync(part).size !== size) fail(400, 'Upload incomplete, try again');
  const name = s(url.searchParams.get('name'), 150).replace(/[\\/:*?"<>|]/g, '_') || 'document';
  run('INSERT OR REPLACE INTO uploads(id,org_id,user_id,name,size,mime,created_at) VALUES(?,?,?,?,?,?,?)', id, u.org_id, u.id, name, size, s(url.searchParams.get('mime'), 100) || 'application/octet-stream', Date.now());
  return send(res, 200, { ok: true, upload_id: id, name, size });
}
const INLINE = /^(application\/pdf|image\/(png|jpe?g|webp|gif)|text\/plain)$/;
function sendFile(res, f, view) {
  const fp = path.join(UP, 'f' + f.id); if (!fs.existsSync(fp)) { send(res, 404, { error: 'File missing' }); return; }
  const inline = view && INLINE.test(f.mime);
  res.writeHead(200, { 'Content-Type': inline ? f.mime : 'application/octet-stream', 'Content-Length': fs.statSync(fp).size, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${f.name.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
  fs.createReadStream(fp).pipe(res);
}

// cleanup old unfinished uploads and sessions every hour
setInterval(() => { try { const cut = Date.now() - 864e5; for (const x of q('SELECT id FROM uploads WHERE created_at<?', cut)) { fs.rmSync(path.join(UP, x.id + '.part'), { force: true }); run('DELETE FROM uploads WHERE id=?', x.id); }
  run('DELETE FROM sessions WHERE expires<?', Date.now()); } catch (e) { console.error(e); } }, 3600e3);

// first owner account (from environment, only if the database is empty)
if (!one('SELECT 1 x FROM users') && process.env.OWNER_PHONE && process.env.OWNER_PASSWORD) {
  const o = run('INSERT INTO orgs(name,plan) VALUES(?,?)', process.env.OWNER_ORG || 'My Organisation', process.env.OWNER_PLAN || 'pro').lastInsertRowid;
  run('INSERT INTO users(org_id,name,phone,role,designation,pw) VALUES(?,?,?,?,?,?)', o, process.env.OWNER_NAME || 'Owner', phoneOf(process.env.OWNER_PHONE), 'admin', 'Admin', hashPw(process.env.OWNER_PASSWORD));
  console.log('Owner account created');
}

// owner password set from the environment: applied once per new value (so later changes in the app are kept)
if (process.env.OWNER_PHONE && process.env.OWNER_PASSWORD) {
  db.exec('CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT)');
  const h = crypto.createHash('sha256').update(process.env.OWNER_PASSWORD).digest('hex'), done = one("SELECT v FROM kv WHERE k='owner_pw'");
  const ow = one('SELECT id FROM users WHERE phone=?', phoneOf(process.env.OWNER_PHONE));
  if (ow && done?.v !== h) { if (done) { run('UPDATE users SET pw=? WHERE id=?', hashPw(process.env.OWNER_PASSWORD), ow.id); run('DELETE FROM sessions WHERE user_id=?', ow.id); console.log('Owner password updated'); }
    run("INSERT OR REPLACE INTO kv VALUES('owner_pw',?)", h); }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.txt': 'text/plain' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let f = decodeURIComponent(url.pathname);
    if (f === '/app' || f === '/login' || f === '/login.html' || f === '/dashboard' || f === '/dashboard.html') f = '/app.html';
    if (/^\/q\/[a-f0-9]{32}$/.test(f)) f = '/quote.html';
    if (f.endsWith('/')) f += 'index.html'; if (!path.extname(f)) f += '.html';
    const full = path.normalize(path.join(PUB, f));
    if (!full.startsWith(PUB) || !fs.existsSync(full)) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(fs.readFileSync(path.join(PUB, 'index.html'))); }
    const ext = path.extname(full);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ['.html', '.js', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' });
    fs.createReadStream(full).pipe(res);
  } catch (e) {
    if (!(e instanceof E)) console.error(e);
    send(res, e.code || 500, { error: e instanceof E ? e.message : 'Something went wrong. Please try again.' });
  }
}).listen(PORT, () => console.log('Ziqrax on', PORT));
