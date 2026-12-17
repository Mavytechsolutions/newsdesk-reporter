/** Ads between stories: admin makes them; readers of the right place see them; views and taps are counted. */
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
import { config } from '../src/config';

let app: INestApplication; let h: ReturnType<typeof request>; let pool: Pool; let admin = '';
const api = (p: string) => `/api/v1${p}`;

beforeAll(async () => {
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
afterAll(async () => { await app?.close(); await pool?.end(); });

it('ads: place-targeted, dated, counted; only admins manage them', async () => {
  const as = { Authorization: `Bearer ${admin}` };
  const ap = (await h.get(api('/locations')).expect(200)).body.find((l: any) => l.slug === 'andhra-pradesh');
  const ds = (await h.get(api(`/locations?parentId=${ap.id}`)).expect(200)).body;
  const ana = ds.find((d: any) => /^anantapur/i.test(d.nameEn)), sss = ds.find((d: any) => /sathya/i.test(d.nameEn));
  const gooty = (await h.get(api(`/locations?parentId=${ana.id}`)).expect(200)).body.find((l: any) => /gooty/i.test(l.nameEn));
  const img = `${config.publicWebUrl}/media/0cc175b9c0f1b6a831c399e269772661.jpg`;
  await h.post(api('/admin/ads')).set(as).send({ advertiser: 'Bad', imageUrl: 'https://evil.com/x.jpg' }).expect(400);
  await h.post(api('/admin/ads')).set(as).send({ advertiser: 'Bad', imageUrl: img, linkUrl: 'javascript:alert(1)' }).expect(400);
  const all = (await h.post(api('/admin/ads')).set(as).send({ advertiser: 'Sai Mobiles', imageUrl: img, linkUrl: '98765 43210', cta: 'WhatsApp' }).expect(201)).body;
  const local = (await h.post(api('/admin/ads')).set(as).send({ advertiser: 'Gooty Sweets', imageUrl: img, linkUrl: 'tel:+919876543210', locationId: ana.id }).expect(201)).body;
  await h.post(api('/admin/ads')).set(as).send({ advertiser: 'Old offer', imageUrl: img, endsAt: '2020-01-01T00:00:00Z' }).expect(201);

  const inGooty = (await h.get(api(`/ads?locationIds=${gooty.id}`)).expect(200)).body.map((a: any) => a.advertiser).sort();
  expect(inGooty).toEqual(['Gooty Sweets', 'Sai Mobiles']);
  const inSss = (await h.get(api(`/ads?locationIds=${sss.id}`)).expect(200)).body;
  expect(inSss.map((a: any) => a.advertiser)).toEqual(['Sai Mobiles']);
  expect(inSss[0].linkUrl).toBe('https://wa.me/919876543210');

  await h.post(api(`/ads/${all.id}/view`)).expect(200);
  await h.post(api(`/ads/${all.id}/view`)).expect(200);
  await h.post(api(`/ads/${all.id}/click`)).expect(200);
  await h.patch(api(`/admin/ads/${local.id}`)).set(as).send({ active: false }).expect(200);
  const list = (await h.get(api('/admin/ads')).set(as).expect(200)).body;
  expect(list.find((a: any) => a.id === all.id)).toMatchObject({ views: 2, clicks: 1, running: true });
  expect(list.find((a: any) => a.id === local.id)).toMatchObject({ running: false, place: ana.nameEn });
  expect((await h.get(api(`/ads?locationIds=${gooty.id}`)).expect(200)).body).toHaveLength(1);
  await h.get(api('/admin/ads')).expect(401);
});
