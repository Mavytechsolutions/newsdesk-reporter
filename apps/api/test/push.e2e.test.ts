/**
 * Phone notifications: the app saves its notification address, and when the admin approves (or rejects) a journalist
 * request a notification goes to that person's phone straight away (sent to a fake Google server here).
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'path';
import http from 'http';
import { AddressInfo } from 'net';
import { generateKeyPairSync } from 'crypto';
import sharp from 'sharp';
import * as schema from '../src/db/schema';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { seed } from '../src/db/seed';
import { SMS_PROVIDER, ConsoleSmsProvider } from '../src/auth/sms/sms.provider';
import { PushService } from '../src/push/push.module';
import { JwtService } from '@nestjs/jwt';
import { config } from '../src/config';

let app: INestApplication;
let h: ReturnType<typeof request>;
let pool: Pool;
let google: http.Server;
const sent: any[] = [];
let admin = '';
const api = (p: string) => `/api/v1${p}`;
const as = (t: string) => ({ Authorization: `Bearer ${t}` });

async function login(phone: string) {
  await h.post(api('/auth/otp/request')).send({ phone }).expect(200);
  const code = app.get<ConsoleSmsProvider>(SMS_PROVIDER).sent.get(`+91${phone}`)!;
  return (await h.post(api('/auth/otp/verify')).send({ phone, code }).expect(200)).body.accessToken as string;
}
/** a reader made directly (the OTP request limit is 3 a minute) */
async function reader(phone: string) {
  const { rows } = await pool.query(`insert into users (phone, language) values ($1, 'en') returning id`, [`+91${phone}`]);
  const tok = await app.get(JwtService).signAsync({ sub: rows[0].id, role: 'READER', amr: 'otp' }, { secret: config.jwtAccessSecret, expiresIn: '15m' });
  return tok as string;
}
const until = async (ok: () => boolean) => { for (let i = 0; i < 40 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); };

beforeAll(async () => {
  // fake Google: sign-in + send
  google = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/token') return res.end(JSON.stringify({ access_token: 'fake-access', expires_in: 3600 }));
      const m = JSON.parse(body).message;
      if (m.token === 'gone-phone') { res.statusCode = 404; return res.end('{}'); }
      sent.push({ auth: req.headers.authorization, ...m });
      res.end('{"name":"ok"}');
    });
  }).listen(0);
  const port = (google.address() as AddressInfo).port;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.FCM_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'mavy-test', client_email: 'push@mavy-test.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  process.env.FCM_TOKEN_URL = `http://127.0.0.1:${port}/token`;
  process.env.FCM_SEND_URL = `http://127.0.0.1:${port}/send`;

  const root = new Pool({ connectionString: process.env.DATABASE_URL!.replace(/\/mavy_test.*/, '/postgres') });
  await root.query('DROP DATABASE IF EXISTS mavy_test WITH (FORCE)');
  await root.query('CREATE DATABASE mavy_test');
  await root.end();
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await migrate(drizzle(pool, { schema }), { migrationsFolder: path.join(__dirname, '..', 'drizzle') });
  await seed(drizzle(pool, { schema }), { samples: false });
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(mod.createNestApplication());
  await app.init();
  h = request(app.getHttpServer()) as any;
  admin = (await h.post(api('/auth/staff/login')).send({ email: 'admin', password: 'AdminPass12345' }).expect(200)).body.accessToken;
});
afterAll(async () => {
  delete process.env.FCM_SERVICE_ACCOUNT; delete process.env.FCM_TOKEN_URL; delete process.env.FCM_SEND_URL;
  await app?.close(); await pool?.end(); google?.close();
});

describe('Journalist approval notification', () => {
  it('goes to the person\'s phone the moment the admin approves, in their language', async () => {
    const reader = await login('9111111111');
    await h.put(api('/me/push-token')).set(as(reader)).send({ token: 'phone-ravi-1', platform: 'android' }).expect(200);
    await h.put(api('/me/push-token')).set(as(reader)).send({ token: 'bad token!', platform: 'android' }).expect(400);
    const ap = (await h.get(api('/locations')).expect(200)).body.find((l: any) => l.slug === 'andhra-pradesh');
    const dist = (await h.get(api(`/locations?parentId=${ap.id}`)).expect(200)).body.find((d: any) => /anantapur/i.test(d.nameEn));
    const jpeg = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#3366aa' } }).jpeg().toBuffer();
    await h.post(api('/journalist/apply')).set(as(reader)).field('name', 'Ravi Kumar').field('locationId', dist.id)
      .field('consent', 'true').attach('file', jpeg, 'aadhaar.jpg').expect(201);
    const [req] = (await h.get(api('/admin/journalist-applications')).set(as(admin)).expect(200)).body;
    await h.post(api(`/admin/journalist-applications/${req.id}/decision`)).set(as(admin)).send({ decision: 'approve' }).expect(201);
    await until(() => sent.length > 0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ token: 'phone-ravi-1', auth: 'Bearer fake-access', data: { type: 'journalist', screen: 'JournalistDesk' } });
    expect(sent[0].notification.title).toMatch(/జర్నలిస్ట్/); // Telugu by default
  });

  it('a rejection is sent with the reason; a phone that removed the app is forgotten', async () => {
    const other = await login('9222222222');
    await h.patch(api('/me')).set(as(other)).send({ language: 'en' }).expect(200);
    await h.put(api('/me/push-token')).set(as(other)).send({ token: 'gone-phone', platform: 'android' }).expect(200);
    await h.put(api('/me/push-token')).set(as(other)).send({ token: 'phone-sita-1', platform: 'android' }).expect(200);
    const ap = (await h.get(api('/locations')).expect(200)).body.find((l: any) => l.slug === 'andhra-pradesh');
    const dist = (await h.get(api(`/locations?parentId=${ap.id}`)).expect(200)).body.find((d: any) => /sathya/i.test(d.nameEn));
    const jpeg = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#aa3366' } }).jpeg().toBuffer();
    await h.post(api('/journalist/apply')).set(as(other)).field('name', 'Sita Devi').field('locationId', dist.id)
      .field('consent', 'true').attach('file', jpeg, 'a.jpg').expect(201);
    const [req] = (await h.get(api('/admin/journalist-applications')).set(as(admin)).expect(200)).body;
    sent.length = 0;
    await h.post(api(`/admin/journalist-applications/${req.id}/decision`)).set(as(admin)).send({ decision: 'reject', note: 'Aadhaar photo not clear' }).expect(201);
    await until(() => sent.length > 0);
    await new Promise((r) => setTimeout(r, 200));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ token: 'phone-sita-1', notification: { title: 'Your journalist request', body: 'Not approved: Aadhaar photo not clear' } });
    expect((await pool.query(`select token from push_tokens where token = 'gone-phone'`)).rowCount).toBe(0);
  });

  it('the master admin can upload the key file instead (checked with Google, kept encrypted, never shown)', async () => {
    const key = process.env.FCM_SERVICE_ACCOUNT!;
    delete process.env.FCM_SERVICE_ACCOUNT;
    expect((await h.get(api('/admin/push')).set(as(admin)).expect(200)).body.configured).toBe(false);
    await h.put(api('/admin/push/key')).set(as(admin)).send({ json: '{"hello":1}' }).expect(400);
    const r = await h.put(api('/admin/push/key')).set(as(admin)).send({ json: key }).expect(200);
    expect(r.body).toMatchObject({ configured: true, where: 'saved', project: 'mavy-test', account: 'push@mavy-test.iam.gserviceaccount.com' });
    expect(JSON.stringify(r.body)).not.toMatch(/PRIVATE KEY/);
    const row = (await pool.query(`select ciphertext from auto_news_secrets where name = 'fcm_service_account'`)).rows[0];
    expect(row.ciphertext).not.toMatch(/PRIVATE/);
    const reader = await login('9333333333');
    await h.put(api('/me/push-token')).set(as(reader)).send({ token: 'phone-raju-1', platform: 'android' }).expect(200);
    const id = (await h.get(api('/me')).set(as(reader)).expect(200)).body.id;
    sent.length = 0;
    await app.get(PushService).toUser(id, { title: 'Test', body: 'Hello' });
    expect(sent[0]).toMatchObject({ token: 'phone-raju-1', notification: { title: 'Test' } });
    const plain = await login('9444444444');
    await h.put(api('/admin/push/key')).set(as(plain)).send({ json: key }).expect(403);
    process.env.FCM_SERVICE_ACCOUNT = key;
  });

  it('guests can save a token; an anonymous call saves nothing', async () => {
    const g = (await h.post(api('/auth/guest')).expect(200)).body.accessToken;
    expect((await h.put(api('/me/push-token')).set(as(g)).send({ token: 'guest-phone', platform: 'android' }).expect(200)).body.saved).toBe(true);
    expect((await h.put(api('/me/push-token')).send({ token: 'x-phone', platform: 'android' }).expect(200)).body.saved).toBe(false);
  });

  it('breaking alert: whole state, or only the readers of one district; respects "breaking alerts off"', async () => {
    const ap = (await h.get(api('/locations')).expect(200)).body.find((l: any) => l.slug === 'andhra-pradesh');
    const ds = (await h.get(api(`/locations?parentId=${ap.id}`)).expect(200)).body;
    const ana = ds.find((d: any) => /^anantapur/i.test(d.nameEn));
    const sss = ds.find((d: any) => /sathya/i.test(d.nameEn));
    const gooty = (await h.get(api(`/locations?parentId=${ana.id}`)).expect(200)).body.find((l: any) => /gooty/i.test(l.nameEn));
    await pool.query('delete from push_tokens');
    // a guest phone in Gooty (place comes with the feed), a logged-in reader in Sri Sathya Sai, one who turned breaking alerts off
    const g = (await h.post(api('/auth/guest')).expect(200)).body.accessToken;
    await h.get(api(`/feed?locationIds=${gooty.id}`)).set(as(g)).set('User-Agent', 'okhttp').expect(200);
    await new Promise((r) => setTimeout(r, 200));
    await h.put(api('/me/push-token')).set(as(g)).send({ token: 'guest-gooty', platform: 'android' }).expect(200);
    const r1 = await reader('9555555555');
    await h.put(api('/me/locations')).set(as(r1)).send({ locationIds: [sss.id] }).expect(200);
    await h.put(api('/me/push-token')).set(as(r1)).send({ token: 'reader-sss', platform: 'android' }).expect(200);
    const r2 = await reader('9666666666');
    await h.put(api('/me/locations')).set(as(r2)).send({ locationIds: [ana.id] }).expect(200);
    await h.patch(api('/me')).set(as(r2)).send({ notifyBreaking: false }).expect(200);
    await h.put(api('/me/push-token')).set(as(r2)).send({ token: 'reader-off', platform: 'android' }).expect(200);

    sent.length = 0;
    const one = await h.post(api('/admin/alerts')).set(as(admin)).send({ title: 'Heavy rain alert', body: 'Schools closed tomorrow', locationId: ana.id }).expect(201);
    expect(one.body).toMatchObject({ phones: 1, sent: 1 });
    expect(sent.map((m) => m.token)).toEqual(['guest-gooty']);
    expect(sent[0].data).toEqual({ type: 'breaking' });

    sent.length = 0;
    const all = await h.post(api('/admin/alerts')).set(as(admin)).send({ title: 'State news', body: 'Something for everyone' }).expect(201);
    expect(all.body.phones).toBe(2);
    expect(sent.map((m) => m.token).sort()).toEqual(['guest-gooty', 'reader-sss']);
    expect((await h.get(api('/admin/alerts')).set(as(admin)).expect(200)).body[0]).toMatchObject({ title: 'State news', sent: 2 });
    await h.post(api('/admin/alerts')).set(as(r1)).send({ title: 'Fake', body: 'Not allowed' }).expect(403);
  });
});


describe('Office notifications', () => {
  it('the admin\'s phone is told about a new journalist request and every story waiting for approval', async () => {
    await h.put(api('/me/push-token')).set(as(admin)).send({ token: 'phone-admin-1', platform: 'android' }).expect(200);
    const rep = await login('9555555555');
    const ap = (await h.get(api('/locations')).expect(200)).body.find((l: any) => l.slug === 'andhra-pradesh');
    const dist = (await h.get(api(`/locations?parentId=${ap.id}`)).expect(200)).body.find((d: any) => /anantapur/i.test(d.nameEn));
    const jpeg = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#33aa66' } }).jpeg().toBuffer();
    sent.length = 0;
    await h.post(api('/journalist/apply')).set(as(rep)).field('name', 'Gopal Rao').field('locationId', dist.id)
      .field('consent', 'true').attach('file', jpeg, 'a.jpg').expect(201);
    await until(() => sent.some((m) => m.token === 'phone-admin-1'));
    const req = sent.find((m) => m.token === 'phone-admin-1');
    expect(req).toMatchObject({ data: { screen: 'AdminRequests' } });
    expect(req.notification.body).toMatch(/Gopal Rao/);

    const [app1] = (await h.get(api('/admin/journalist-applications')).set(as(admin)).expect(200)).body.filter((a: any) => a.name === 'Gopal Rao');
    await h.post(api(`/admin/journalist-applications/${app1.id}/decision`)).set(as(admin)).send({ decision: 'approve' }).expect(201);
    const cat = (await h.get(api('/categories')).expect(200)).body.find((c: any) => c.slug === 'sports');
    sent.length = 0;
    await h.post(api('/journalist/posts')).set(as(rep)).send({
      language: 'en', headline: 'Gooty school wins the district cricket cup', body: 'The Gooty government school team won the district cricket cup final on Sunday at the stadium.',
      categoryId: cat.id, locationId: dist.id,
    }).expect(201);
    await until(() => sent.some((m) => m.token === 'phone-admin-1'));
    const story = sent.find((m) => m.token === 'phone-admin-1');
    expect(story).toMatchObject({ data: { screen: 'AdminReview' } });
    expect(story.notification.body).toMatch(/Gooty school wins/);
    expect(story.notification.body).toMatch(/Gopal Rao/);

    // a normal story: approving it sends no alert to readers
    const reader1 = await reader('9676767676');
    await h.put(api('/me/push-token')).set(as(reader1)).send({ token: 'phone-reader-b', platform: 'android' }).expect(200);
    const [normal] = (await h.get(api('/newsroom/articles?statuses=SUBMITTED')).set(as(admin)).expect(200)).body.items;
    const pub = async (id: string) => { let r: any; for (const action of ['start_review', 'approve', 'publish']) r = (await h.post(api(`/newsroom/articles/${id}/transition`)).set(as(admin)).send({ action })).body; return r; };
    sent.length = 0;
    expect((await pub(normal.id)).alert).toBeUndefined();
    await new Promise((r) => setTimeout(r, 200));
    expect(sent.some((m) => m.token === 'phone-reader-b')).toBe(false);

    // the reporter ticks "breaking news": the office sees it, and approving it alerts every reader
    sent.length = 0;
    await h.post(api('/journalist/posts')).set(as(rep)).send({
      language: 'en', headline: 'Fire breaks out at Gooty market yard', body: 'A fire broke out at the Gooty market yard on Sunday night. Fire engines reached the spot quickly.',
      categoryId: cat.id, locationId: dist.id, isBreaking: true,
    }).expect(201);
    await until(() => sent.some((m) => m.token === 'phone-admin-1'));
    expect(sent.find((m) => m.token === 'phone-admin-1').notification.body).toMatch(/BREAKING/);
    const [brk] = (await h.get(api('/newsroom/articles?statuses=SUBMITTED')).set(as(admin)).expect(200)).body.items;
    expect(brk.isBreaking).toBe(true);
    sent.length = 0;
    const done = await pub(brk.id);
    expect(done.alert.sent).toBeGreaterThan(0);
    const alert = sent.find((m) => m.token === 'phone-reader-b');
    expect(alert.notification.title).toMatch(/Breaking news: Fire breaks out/);
    expect(alert.data).toMatchObject({ type: 'story', slug: brk.slug });

    // tapping the reporter opens their page: name, level, every live story
    const card = (await h.get(api(`/articles/${brk.slug}?lang=en`)).expect(200)).body;
    expect(card.reporterId).toBeTruthy();
    const page = (await h.get(api(`/reporters/${card.reporterId}`)).expect(200)).body;
    expect(page).toMatchObject({ name: 'Gopal Rao', stories: 2, level: 'JUNIOR' });
    expect(page.phone).toBeUndefined();
    const mine = (await h.get(api(`/articles?authorId=${card.reporterId}&lang=en`)).expect(200)).body.items.map((x: any) => x.headline);
    expect(mine).toEqual(['Fire breaks out at Gooty market yard', 'Gooty school wins the district cricket cup']);
    const adminId = (await h.get(api('/me')).set(as(admin)).expect(200)).body.id;
    await h.get(api(`/reporters/${adminId}`)).expect(404); // office accounts have no reporter page

    // ---- points → wallet → withdrawal to UPI ----
    let w = (await h.get(api('/journalist/wallet')).set(as(rep)).expect(200)).body;
    expect(w).toMatchObject({ points: 10, pointsValuePaise: 500, walletPaise: 0, pointsPerRupee: 2, minWithdrawPaise: 10000 });
    // the office changes the rules: double points, ₹2 minimum
    await h.put(api('/admin/wallet/rules')).set(as(rep)).send({}).expect(403);
    await h.put(api('/admin/wallet/rules')).set(as(admin)).send({ perPost: { JUNIOR: 5, JOURNALIST: 10, SENIOR: 20 }, multiplier: 2, pointsPerRupee: 2, minWithdrawRupees: 2 }).expect(200);
    expect((await h.get(api('/journalist/me')).set(as(rep)).expect(200)).body).toMatchObject({ pointsPerPost: 10, doublePoints: 2, pointsValuePaise: 500 });
    expect((await h.post(api('/journalist/wallet/claim')).set(as(rep)).send({}).expect(201)).body).toMatchObject({ moved: 10, addedPaise: 500, walletPaise: 500 });
    await h.post(api('/journalist/wallet/claim')).set(as(rep)).send({}).expect(400); // nothing left
    const upi = { upiId: 'gopal@okhdfc', upiName: 'Gopal Rao' };
    await h.post(api('/journalist/wallet/withdraw')).set(as(rep)).send({ ...upi, amountRupees: 1 }).expect(400); // below ₹2
    await h.post(api('/journalist/wallet/withdraw')).set(as(rep)).send({ ...upi, amountRupees: 9 }).expect(400); // only ₹5
    await h.post(api('/journalist/wallet/withdraw')).set(as(rep)).send({ upiId: 'not a upi', upiName: 'Gopal', amountRupees: 3 }).expect(400);
    sent.length = 0;
    const req1 = (await h.post(api('/journalist/wallet/withdraw')).set(as(rep)).send({ ...upi, amountRupees: 3 }).expect(201)).body;
    await until(() => sent.some((m) => m.token === 'phone-admin-1'));
    expect(sent.find((m) => m.token === 'phone-admin-1').notification.body).toMatch(/Gopal Rao · ₹3 · UPI gopal@okhdfc/);
    await h.post(api('/journalist/wallet/withdraw')).set(as(rep)).send({ ...upi, amountRupees: 2 }).expect(409); // one at a time
    const list = (await h.get(api('/admin/wallet/withdrawals?status=PENDING')).set(as(admin)).expect(200)).body;
    expect(list).toMatchObject({ pendingCount: 1, pendingPaise: 300, items: [{ id: req1.id, name: 'Gopal Rao', upiId: 'gopal@okhdfc', amountPaise: 300 }] });
    await h.get(api('/admin/wallet/withdrawals')).set(as(rep)).expect(403);
    // rejected → money back in the wallet
    await h.post(api(`/admin/wallet/withdrawals/${req1.id}/reject`)).set(as(admin)).send({ reason: 'UPI name does not match' }).expect(201);
    expect((await h.get(api('/journalist/wallet')).set(as(rep)).expect(200)).body.walletPaise).toBe(500);
    // asked again → paid with the UPI reference
    const req2 = (await h.post(api('/journalist/wallet/withdraw')).set(as(rep)).send({ ...upi, amountRupees: 5 }).expect(201)).body;
    sent.length = 0;
    const paid = (await h.post(api(`/admin/wallet/withdrawals/${req2.id}/paid`)).set(as(admin)).send({ utr: '412345678901' }).expect(201)).body;
    expect(paid).toMatchObject({ status: 'PAID', utr: '412345678901' });
    await h.post(api(`/admin/wallet/withdrawals/${req2.id}/reject`)).set(as(admin)).send({ reason: 'twice' }).expect(409);
    await until(() => sent.some((m) => /Paid/.test(m.notification.title)));
    expect(sent.find((m) => /Paid/.test(m.notification.title)).notification.title).toMatch(/₹5/);
    w = (await h.get(api('/journalist/wallet')).set(as(rep)).expect(200)).body;
    expect(w.walletPaise).toBe(0);
    expect(w.history.map((x: any) => [x.type, x.amountPaise])).toEqual([['WITHDRAW', -500], ['REFUND', 300], ['WITHDRAW', -300], ['CLAIM', 500]]);
    expect(w.lastUpi).toEqual(upi);
  });
});
