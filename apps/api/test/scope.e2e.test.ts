/** News area: National / International stories need no place, show to every reader and in their section; Local stay local. */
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

let app: INestApplication; let h: ReturnType<typeof request>; let pool: Pool; let admin = '';
const api = (p: string) => `/api/v1${p}`;

describe('News area (scope)', () => {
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

  it('puts each story in the right place', async () => {
    const as = { Authorization: `Bearer ${admin}` };
    const cats = (await h.get(api('/categories')).expect(200)).body;
    const sports = cats.find((c: any) => c.slug === 'sports');
    const national = cats.find((c: any) => c.slug === 'national');
    const ap = (await h.get(api('/locations')).expect(200)).body.find((l: any) => l.slug === 'andhra-pradesh');
    const atp = (await h.get(api(`/locations?parentId=${ap.id}`)).expect(200)).body.find((l: any) => l.nameEn === 'Anantapur');
    const tr = (t: string) => [{ language: 'en', headline: t, summary: `${t} — summary of the news today.`, body: `${t}. The full story of the news today, with details.` }];
    const publish = async (id: string) => { for (const s of ['submit', 'start_review', 'approve', 'publish']) await h.post(api(`/newsroom/articles/${id}/transition`)).set(as).send({ action: s }).catch(() => undefined); };

    // local story needs a place
    await h.post(api('/newsroom/articles')).set(as).send({ categoryId: sports.id, locationIds: [], translations: tr('Local cricket match held') }).expect(400);
    const local = (await h.post(api('/newsroom/articles')).set(as).send({ categoryId: sports.id, locationIds: [atp.id], translations: tr('Local cricket match held') }).expect(201)).body;
    // national sports story: no place, any topic
    const nat = (await h.post(api('/newsroom/articles')).set(as).send({ categoryId: sports.id, scope: 'NATIONAL', locationIds: [atp.id], translations: tr('India wins the cricket series') }).expect(201)).body;
    // choosing the National section makes it national even with a place
    const nat2 = (await h.post(api('/newsroom/articles')).set(as).send({ categoryId: national.id, locationIds: [atp.id], translations: tr('Parliament passes new bill') }).expect(201)).body;
    for (const a of [local, nat, nat2]) await publish(a.id);

    const tab = async (t: string, extra = '') => (await h.get(api(`/feed?tab=${t}&lang=en${extra}`)).expect(200)).body.items.map((x: any) => x.headline);
    expect(await tab('national')).toEqual(expect.arrayContaining(['India wins the cricket series', 'Parliament passes new bill']));
    expect(await tab('national')).not.toContain('Local cricket match held');
    // a reader of another district sees national news but not Anantapur's local news
    const other = (await h.get(api(`/locations?parentId=${ap.id}`)).expect(200)).body.find((l: any) => l.nameEn !== 'Anantapur');
    const fy = await tab('for-you', `&locationIds=${other.id}`);
    expect(fy).toEqual(expect.arrayContaining(['India wins the cricket series', 'Parliament passes new bill']));
    expect(fy).not.toContain('Local cricket match held');
    const items = (await h.get(api('/feed?tab=national&lang=en')).expect(200)).body.items;
    expect(items.find((x: any) => x.headline === 'India wins the cricket series')).toMatchObject({ scope: 'NATIONAL', placeLine: 'India', locations: [] });
    expect((await h.get(api('/feed?tab=sports&lang=en')).expect(200)).body.items.find((x: any) => x.headline === 'Local cricket match held').placeLine).toBe('Anantapur, Andhra Pradesh');
  });
});
