/**
 * Admin dashboard: app installs / active phones are counted from the app's own requests, readers are listed with details,
 * only the master admin can see it, and a reader can be blocked.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'path';
import * as schema from '../src/db/schema';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { seed } from '../src/db/seed';
import { SMS_PROVIDER, ConsoleSmsProvider } from '../src/auth/sms/sms.provider';

let app: INestApplication;
let http: ReturnType<typeof request>;
let pool: Pool;
let admin = '';
let editor = '';
const api = (p: string) => `/api/v1${p}`;
const as = (t: string) => ({ Authorization: `Bearer ${t}` });
/** the admin uses the web page in a browser */
const web = (t: string) => ({ Authorization: `Bearer ${t}`, 'User-Agent': 'Mozilla/5.0 Chrome' });
const PHONE_UA = { 'User-Agent': 'okhttp/4.12.0' };
const wait = () => new Promise((r) => setTimeout(r, 150)); // counting is saved in the background

async function login(phone: string, guest?: string) {
  const sms = app.get<ConsoleSmsProvider>(SMS_PROVIDER);
  await http.post(api('/auth/otp/request')).send({ phone }).expect(200);
  const code = sms.sent.get(`+91${phone}`)!;
  const req = http.post(api('/auth/otp/verify')).set(PHONE_UA);
  if (guest) req.set(as(guest));
  return (await req.send({ phone, code }).expect(200)).body.accessToken as string;
}

beforeAll(async () => {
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
  http = request(app.getHttpServer()) as any;
  admin = (await http.post(api('/auth/staff/login')).set('User-Agent', 'Mozilla/5.0').send({ email: 'admin', password: 'AdminPass12345' }).expect(200)).body.accessToken;
  await http.post(api('/admin/staff')).set(web(admin))
    .send({ email: 'me@test.mavy', password: 'EditorPass123', name: 'Managing Editor', role: 'MANAGING_EDITOR' }).expect(201);
  editor = (await http.post(api('/auth/staff/login')).set('User-Agent', 'Mozilla/5.0').send({ email: 'me@test.mavy', password: 'EditorPass123' }).expect(200)).body.accessToken;
});
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('Admin dashboard', () => {
  let anantapur = '';
  let gooty = '';
  let reader = '';
  let readerId = '';

  it('counts each phone once: a guest install, then the same phone after login', async () => {
    const ap = (await http.get(api('/locations')).expect(200)).body.find((l: any) => l.slug === 'andhra-pradesh');
    const districts = (await http.get(api(`/locations?parentId=${ap.id}`)).expect(200)).body;
    anantapur = districts.find((d: any) => /anantapur/i.test(d.nameEn)).id;
    gooty = (await http.get(api(`/locations?parentId=${anantapur}`)).expect(200)).body.find((l: any) => /gooty/i.test(l.nameEn)).id;

    // two phones install the app (guest) and open the feed for their place
    const g1 = (await http.post(api('/auth/guest')).expect(200)).body.accessToken;
    const g2 = (await http.post(api('/auth/guest')).expect(200)).body.accessToken;
    await http.get(api(`/feed?locationIds=${gooty}&lang=te`)).set(as(g1)).set(PHONE_UA).set('X-App-Version', '1.0.99999').expect(200);
    await http.get(api(`/feed?locationIds=${anantapur}&lang=en`)).set(as(g2)).set(PHONE_UA).expect(200);
    await wait();
    // the first phone logs in with its number and chooses Gooty
    reader = await login('9000000001', g1);
    await http.put(api('/me/locations')).set(as(reader)).set(PHONE_UA).send({ locationIds: [gooty], primaryId: gooty }).expect(200);
    await http.patch(api('/me')).set(as(reader)).set(PHONE_UA).send({ name: 'Ravi Kumar' }).expect(200);
    await wait();
    // the admin web page is not an app install
    await http.get(api('/admin/dashboard')).set(web(admin)).set('User-Agent', 'Mozilla/5.0 Chrome').expect(200);
    await wait();

    const d = (await http.get(api('/admin/dashboard')).set(web(admin)).expect(200)).body;
    expect(d.app).toMatchObject({ installs: 2, new_today: 2, logged_in: 1 });
    expect(d.app.active).toMatchObject({ today: 3, week: 3 }); // two guests + the same first phone after login (login day only)
    expect(d.app.versions).toEqual(expect.arrayContaining([{ v: '1.0.99999', n: 1 }]));
    expect(d.users).toMatchObject({ readers: 1, today: 1, journalists: 0, pending_requests: 0 });
    const ana = d.users.districts.find((x: any) => x.id === anantapur);
    expect(ana).toMatchObject({ n: 2, users: 1 }); // Ravi (Gooty) + the second guest phone
    expect(d.series).toHaveLength(30);
    expect(d.series[29]).toMatchObject({ new_users: 1, installs: 2 });
    expect(d.trackingSince).toBeTruthy();
  });

  it('lists readers with their details, and finds them by name or number', async () => {
    const list = (await http.get(api('/admin/users?kind=readers')).set(web(admin)).expect(200)).body;
    expect(list.total).toBe(1);
    const r = list.items[0];
    readerId = r.id;
    expect(r).toMatchObject({ name: 'Ravi Kumar', phone: '+919000000001', role: 'READER', status: 'ACTIVE', platform: 'android', logins: 1 });
    expect(r.places).toMatch(/Gooty \(Ananta/);
    expect(r.last_active).toBeTruthy();
    expect((await http.get(api('/admin/users?q=ravi')).set(web(admin)).expect(200)).body.total).toBe(1);
    expect((await http.get(api('/admin/users?q=00001')).set(web(admin)).expect(200)).body.total).toBe(1);
    expect((await http.get(api('/admin/users?q=nobody')).set(web(admin)).expect(200)).body.total).toBe(0);
    expect((await http.get(api(`/admin/users?districtId=${anantapur}`)).set(web(admin)).expect(200)).body.total).toBe(1);
    const staff = (await http.get(api('/admin/users?kind=staff')).set(web(admin)).expect(200)).body;
    expect(staff.items.map((u: any) => u.role)).toEqual(expect.arrayContaining(['SUPER_ADMIN', 'MANAGING_EDITOR']));
    expect(JSON.stringify(staff)).not.toMatch(/password|\$2[aby]\$/);

    const one = (await http.get(api(`/admin/users/${readerId}`)).set(web(admin)).expect(200)).body;
    expect(one.placesList[0]).toMatchObject({ name: expect.stringMatching(/Gooty/), primary: true });
    expect(one.sessions).toMatchObject({ active: 1, last_method: 'otp' });
  });

  it('only the master admin can see it', async () => {
    await http.get(api('/admin/dashboard')).set(web(editor)).expect(403);
    await http.get(api('/admin/users')).set(web(editor)).expect(403);
    await http.get(api('/admin/users')).set(as(reader)).expect(403);
    await http.get(api('/admin/dashboard')).expect(401);
  });

  it('can block a reader (logged out at once) and allow them again; staff are not blocked here', async () => {
    await http.patch(api(`/admin/users/${readerId}/status`)).set(web(admin)).send({ status: 'SUSPENDED' }).expect(200);
    await http.get(api('/me')).set(as(reader)).expect(401);
    expect((await http.get(api('/admin/users?kind=suspended')).set(web(admin)).expect(200)).body.total).toBe(1);
    await http.patch(api(`/admin/users/${readerId}/status`)).set(web(admin)).send({ status: 'ACTIVE' }).expect(200);
    const staff = (await http.get(api('/admin/users?kind=staff')).set(web(admin)).expect(200)).body.items[0];
    await http.patch(api(`/admin/users/${staff.id}/status`)).set(web(admin)).send({ status: 'SUSPENDED' }).expect(400);
    await http.patch(api(`/admin/users/${readerId}/status`)).set(web(admin)).send({ status: 'DELETED' }).expect(400);
  });
});
