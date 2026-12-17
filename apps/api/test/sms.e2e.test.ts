/** Real OTP SMS through Fast2SMS (a fake Fast2SMS here): key saved by the master admin, then every login gets a real code. */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'path';
import http from 'http';
import { AddressInfo } from 'net';
import * as schema from '../src/db/schema';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { seed } from '../src/db/seed';
import { SMS_PROVIDER, ConsoleSmsProvider } from '../src/auth/sms/sms.provider';

let app: INestApplication; let h: ReturnType<typeof request>; let pool: Pool; let fake: http.Server;
const GOOD = 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
const smsSent: URLSearchParams[] = [];
let admin = '';
const api = (p: string) => `/api/v1${p}`;

beforeAll(async () => {
  fake = http.createServer((req, res) => {
    const u = new URL(req.url!, 'http://x'); res.setHeader('Content-Type', 'application/json');
    const ok = u.searchParams.get('authorization') === GOOD;
    if (u.pathname === '/dev/wallet') return res.end(JSON.stringify(ok ? { return: true, wallet: '512.40' } : { return: false, message: 'Invalid Authentication' }));
    if (u.pathname === '/dev/bulkV2') { if (ok) smsSent.push(u.searchParams); return res.end(JSON.stringify({ return: ok, request_id: 'x', message: ok ? ['SMS sent'] : ['Invalid'] })); }
    res.statusCode = 404; res.end('{}');
  }).listen(0);
  process.env.FAST2SMS_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  const root = new Pool({ connectionString: process.env.DATABASE_URL!.replace(/\/mavy_test.*/, '/postgres') });
  await root.query('DROP DATABASE IF EXISTS mavy_test WITH (FORCE)'); await root.query('CREATE DATABASE mavy_test'); await root.end();
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await migrate(drizzle(pool, { schema }), { migrationsFolder: path.join(__dirname, '..', 'drizzle') });
  await seed(drizzle(pool, { schema }), { samples: false });
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(mod.createNestApplication()); await app.init();
  h = request(app.getHttpServer()) as any;
  admin = (await h.post(api('/auth/staff/login')).send({ email: 'admin', password: 'AdminPass12345' }).expect(200)).body.accessToken;
});
afterAll(async () => { delete process.env.FAST2SMS_URL; await app?.close(); await pool?.end(); fake?.close(); });

describe('OTP by real SMS', () => {
  it('a wrong key is refused; the right one is saved encrypted and shows the balance', async () => {
    const as = { Authorization: `Bearer ${admin}` };
    expect((await h.get(api('/admin/sms')).set(as).expect(200)).body.on).toBe(false);
    await h.put(api('/admin/sms/key')).set(as).send({ key: 'wrongwrongwrongwrongwrong123' }).expect(400);
    const r = await h.put(api('/admin/sms/key')).set(as).send({ key: GOOD }).expect(200);
    expect(r.body).toMatchObject({ on: true, where: 'saved', balance: '512.40', sender: 'MAVY', template: '206273' });
    expect(JSON.stringify(r.body)).not.toContain(GOOD);
    expect((await pool.query(`select ciphertext from auto_news_secrets where name = 'fast2sms_api_key'`)).rows[0].ciphertext).not.toContain(GOOD);
  });
  it('login OTP goes by SMS (not to the server window) and only that code works', async () => {
    await h.post(api('/auth/otp/request')).send({ phone: '9876543210' }).expect(200);
    expect(smsSent).toHaveLength(1);
    const q = smsSent[0];
    expect(q.get('numbers')).toBe('9876543210');
    expect(q.get('route')).toBe('dlt');
    const code = q.get('variables_values')!;
    expect(code).toMatch(/^\d{6}$/);
    expect(app.get<ConsoleSmsProvider>(SMS_PROVIDER).sent.get('+919876543210')).toBeUndefined();
    await h.post(api('/auth/otp/verify')).send({ phone: '9876543210', code: '1234' }).expect(401);
    await h.post(api('/auth/otp/verify')).send({ phone: '9876543210', code }).expect(200);
  });
});
