/** Video stories: any normal YouTube link is accepted and kept as the video id; other links are refused; the Videos feed lists them. */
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
import { youtubeId } from '../src/common/youtube';
import { JwtService } from '@nestjs/jwt';
import { config } from '../src/config';

let app: INestApplication; let h: ReturnType<typeof request>; let pool: Pool; let admin = '';
const api = (p: string) => `/api/v1${p}`;

describe('YouTube links', () => {
  it('understands every usual YouTube address', () => {
    for (const u of ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10', 'youtube.com/shorts/dQw4w9WgXcQ',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/live/dQw4w9WgXcQ?feature=share', 'dQw4w9WgXcQ'])
      expect(youtubeId(u)).toBe('dQw4w9WgXcQ');
    for (const u of ['https://vimeo.com/123', 'https://evil.com/watch?v=dQw4w9WgXcQ', 'hello', 'https://youtu.be/short'])
      expect(youtubeId(u)).toBeNull();
  });
});

describe('Video stories', () => {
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

  it('a newsroom story with a YouTube link plays the video in the app and on the website', async () => {
    const as = { Authorization: `Bearer ${admin}` };
    const cats = (await h.get(api('/categories')).expect(200)).body.filter((c: any) => !c.isVirtual);
    const ap = (await h.get(api('/locations')).expect(200)).body.find((l: any) => l.slug === 'andhra-pradesh');
    const base = { categoryId: cats[0].id, locationIds: [ap.id], translations: [{ language: 'en', headline: 'Video story about the new bridge', summary: 'The new bridge in Anantapur was opened today by officials.', body: 'The new bridge in Anantapur was opened today by officials. Many people came.' }] };
    await h.post(api('/newsroom/articles')).set(as).send({ ...base, videoUrl: 'https://vimeo.com/1' }).expect(400);
    const a = (await h.post(api('/newsroom/articles')).set(as).send({ ...base, videoUrl: 'https://youtu.be/dQw4w9WgXcQ?si=x' }).expect(201)).body;
    for (const step of ['submit', 'start_review', 'approve', 'publish'])
      await h.post(api(`/newsroom/articles/${a.id}/transition`)).set(as).send({ action: step }).catch(() => undefined);
    const vids = (await h.get(api('/feed?tab=videos&lang=en')).expect(200)).body.items;
    expect(vids).toHaveLength(1);
    expect(vids[0]).toMatchObject({ youtubeId: 'dQw4w9WgXcQ' });
    expect((await h.get(api('/feed?tab=for-you&lang=en')).expect(200)).body.items[0].youtubeId).toBe('dQw4w9WgXcQ');
    const page = await h.get(`/n/${vids[0].slug}`).expect(200);
    expect(page.text).toContain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(page.headers['content-security-policy']).toContain('frame-src https://www.youtube-nocookie.com');

    // Facebook-style reactions on the same story
    const mk = async (phone: string) => {
      const { rows } = await pool.query(`insert into users (phone) values ($1) returning id`, [phone]);
      return app.get(JwtService).signAsync({ sub: rows[0].id, role: 'READER', amr: 'otp' }, { secret: config.jwtAccessSecret, expiresIn: '15m' });
    };
    const r1 = await mk('+919000000011'), r2 = await mk('+919000000012'), r3 = await mk('+919000000013');
    const id = vids[0].id;
    await h.post(api(`/articles/${id}/reaction`)).set({ Authorization: `Bearer ${r1}` }).send({ reaction: 'love' }).expect(200);
    await h.post(api(`/articles/${id}/reaction`)).set({ Authorization: `Bearer ${r2}` }).send({ reaction: 'love' }).expect(200);
    const last = await h.post(api(`/articles/${id}/reaction`)).set({ Authorization: `Bearer ${r3}` }).send({ reaction: 'angry' }).expect(200);
    expect(last.body).toMatchObject({ myReaction: 'angry', likeCount: 3, topReactions: ['love', 'angry'] });
    await h.post(api(`/articles/${id}/reaction`)).set({ Authorization: `Bearer ${r3}` }).send({ reaction: 'party' }).expect(400);
    const mine = (await h.get(api('/feed?tab=videos&lang=en')).set({ Authorization: `Bearer ${r1}` }).expect(200)).body.items[0];
    expect(mine).toMatchObject({ myReaction: 'love', liked: true, likeCount: 3, topReactions: ['love', 'angry'] });
    const changed = await h.post(api(`/articles/${id}/reaction`)).set({ Authorization: `Bearer ${r1}` }).send({ reaction: 'none' }).expect(200);
    expect(changed.body).toMatchObject({ myReaction: null, likeCount: 2 });
  });
});
