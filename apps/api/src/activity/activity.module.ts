/**
 * App usage + admin dashboard (master admin only).
 *
 *   GET   /admin/dashboard              installs, active phones, users, journalists, stories, 30-day chart, top stories
 *   GET   /admin/users                  ?q=&kind=all|readers|journalists|staff|suspended&districtId=&sort=new|active|name|points&page=&limit=&all=1
 *   GET   /admin/users/:id              one person: places, sections, reading, comments, stories, logins, app use
 *   PATCH /admin/users/:id/status       { status: ACTIVE | SUSPENDED }  readers only (staff are handled in Sub-admins)
 *
 * How phones are counted: every request from the app carries a token. Before login it is a guest token
 * ("guest:<id>", made once per install); after phone login it is the user id. The first time a token is seen
 * a row is made in app_devices, and each day it is seen a row goes into app_active_days. Counting started
 * on 17 Dec 2026, so installs from before that day show up only when those phones open the app again.
 * No IP address, phone number or phone model is stored for this.
 */
import {
  BadRequestException, Body, Controller, Get, Global, Injectable, Logger, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Query,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { sql, SQL } from 'drizzle-orm';
import { Db, InjectDb } from '../db/db.module';
import { AuthUser, ClientIp, CurrentUser, Roles } from '../common/auth.decorators';
import { AuditService } from '../audit/audit.module';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TODAY = sql`(now() at time zone 'Asia/Kolkata')::date`;
const TODAY_START = sql`(date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`;
/** app numbers leave out the newsroom / admin web pages */
const NOT_WEB = sql`coalesce(d.platform, 'android') <> 'web'`;

// ======================= tracking =======================
@Injectable()
export class ActivityService {
  private readonly log = new Logger('Activity');
  private readonly seen = new Map<string, { day: string; at: number; sig: string }>();
  constructor(@InjectDb() private readonly db: Db) {}

  /** Called by the auth guard for every request with a valid token. Never throws, never slows the request. */
  touch(req: any) {
    try {
      const user: AuthUser | undefined = req.user;
      if (!user?.id || process.env.ACTIVITY_TRACKING === 'off') return;
      const h = req.headers ?? {};
      const ua = String(h['user-agent'] ?? '');
      const hp = String(h['x-app-platform'] ?? '').toLowerCase();
      const platform = hp === 'android' || hp === 'ios' ? hp : /Mozilla\//.test(ua) ? 'web' : 'android';
      const hv = String(h['x-app-version'] ?? '');
      const version = /^[\w.\-]{1,24}$/.test(hv) ? hv : null;
      let language: string | null = null;
      let locs: string[] | null = null;
      if (user.guest && /\/feed/.test(String(req.url ?? ''))) {
        const q = req.query ?? {};
        if (q.lang === 'te' || q.lang === 'en') language = q.lang;
        if (typeof q.locationIds === 'string') {
          const ids = q.locationIds.split(',').filter((x: string) => UUID.test(x)).slice(0, 10);
          if (ids.length) locs = ids;
        }
      }
      const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
      const sig = [platform, version, language, locs?.join(',')].join('|');
      const prev = this.seen.get(user.id);
      const now = Date.now();
      if (prev && prev.day === day && now - prev.at < 5 * 60_000 && (prev.sig === sig || (!version && !language && !locs))) return;
      if (this.seen.size > 50_000) this.seen.clear();
      this.seen.set(user.id, { day, at: now, sig });
      void this.save(user, platform, version, language, locs, !prev || prev.day !== day).catch((e) => {
        this.seen.delete(user.id);
        this.log.warn(`could not save app use: ${e.message}`);
      });
    } catch { /* never break a request because of counting */ }
  }

  private async save(user: AuthUser, platform: string, version: string | null, language: string | null, locs: string[] | null, newDay: boolean) {
    const userId = user.guest ? null : user.id;
    const locArr = locs ? sql`${`{${locs.join(',')}}`}::uuid[]` : sql`null::uuid[]`;
    await this.db.execute(sql`
      insert into app_devices (subject, user_id, platform, app_version, language, location_ids)
      values (${user.id}, ${userId}, ${platform}, ${version}, ${language}, ${locArr})
      on conflict (subject) do update set
        last_seen = now(),
        user_id = coalesce(app_devices.user_id, excluded.user_id),
        platform = case when excluded.platform = 'web' and app_devices.platform <> 'web' then app_devices.platform else excluded.platform end,
        app_version = coalesce(excluded.app_version, app_devices.app_version),
        language = coalesce(excluded.language, app_devices.language),
        location_ids = coalesce(excluded.location_ids, app_devices.location_ids)`);
    if (newDay) await this.db.execute(sql`insert into app_active_days (day, subject) values (${TODAY}, ${user.id}) on conflict do nothing`);
  }
}

// ======================= admin API =======================
class UsersQuery {
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsIn(['all', 'readers', 'journalists', 'staff', 'suspended']) kind?: string;
  @IsOptional() @IsUUID() districtId?: string;
  @IsOptional() @IsIn(['new', 'active', 'name', 'points', 'reads']) sort?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsIn(['1']) all?: string;
}
class StatusDto { @IsIn(['ACTIVE', 'SUSPENDED']) status: 'ACTIVE' | 'SUSPENDED'; }

@Injectable()
export class DashboardService {
  constructor(@InjectDb() private readonly db: Db, private readonly audit: AuditService) {}
  private async rows<T = any>(q: SQL): Promise<T[]> {
    try { return (await this.db.execute(q)).rows as T[]; } catch (e: any) { throw new Error(`dashboard query failed: ${e.cause?.message ?? e.message}`); }
  }
  private async one<T = any>(q: SQL): Promise<T> { return (await this.rows<T>(q))[0]; }

  async dashboard() {
    const [app, active, versions, users, langs, districts, noPlace, content, reads, series, top, topJournalists, since] = await Promise.all([
      this.one(sql`
        select count(*)::int installs,
          count(*) filter (where d.first_seen >= ${TODAY_START})::int new_today,
          count(*) filter (where d.first_seen >= now() - interval '7 days')::int new_7d,
          count(*) filter (where d.first_seen >= now() - interval '30 days')::int new_30d,
          count(*) filter (where d.user_id is not null)::int logged_in
        from app_devices d
        where ${NOT_WEB} and (d.subject like 'guest:%'
          or not exists (select 1 from app_devices g where g.user_id = d.user_id and g.subject like 'guest:%'))`),
      this.one(sql`
        select count(distinct a.subject) filter (where a.day = ${TODAY})::int "today",
          count(distinct a.subject) filter (where a.day > ${TODAY} - 7)::int "week",
          count(distinct a.subject) filter (where a.day > ${TODAY} - 30)::int "month"
        from app_active_days a join app_devices d on d.subject = a.subject
        where a.day > ${TODAY} - 30 and ${NOT_WEB}`),
      this.rows(sql`
        select coalesce(d.app_version, 'older') v, count(*)::int n from app_devices d
        where ${NOT_WEB} and d.last_seen > now() - interval '30 days' group by 1 order by 2 desc limit 8`),
      this.one(sql`
        select count(*) filter (where role = 'READER')::int readers,
          count(*) filter (where role = 'READER' and created_at >= ${TODAY_START})::int "today",
          count(*) filter (where role = 'READER' and created_at >= now() - interval '7 days')::int "week",
          count(*) filter (where role = 'READER' and created_at >= now() - interval '30 days')::int "month",
          count(*) filter (where contributor_level is not null)::int journalists,
          count(*) filter (where role <> 'READER' and password_hash is not null)::int staff,
          count(*) filter (where status = 'SUSPENDED')::int suspended,
          (select count(*)::int from journalist_applications where status = 'PENDING') pending_requests
        from users where deleted_at is null`),
      this.rows(sql`select language l, count(*)::int n from users where deleted_at is null and role = 'READER' group by 1`),
      this.rows(sql`
        with pp as (
          select ul.user_id::text who, ul.location_id from user_locations ul join users u on u.id = ul.user_id
          where u.role = 'READER' and u.deleted_at is null
          union
          select d.subject, unnest(d.location_ids) from app_devices d
          where d.subject like 'guest:%' and d.user_id is null and d.location_ids is not null)
        select dist.id, dist.name_en name, count(distinct pp.who)::int n,
          count(distinct pp.who) filter (where pp.who not like 'guest:%')::int users
        from pp join locations l on l.id = pp.location_id
        join locations dist on dist.type = 'DISTRICT' and l.path like '%/' || dist.id || '/%'
        group by dist.id, dist.name_en order by n desc limit 30`),
      this.one(sql`
        select count(*)::int n from users u where u.deleted_at is null and u.role = 'READER'
        and not exists (select 1 from user_locations ul where ul.user_id = u.id)`),
      this.one(sql`
        select count(*) filter (where status = 'PUBLISHED')::int published,
          count(*) filter (where status = 'PUBLISHED' and published_at >= ${TODAY_START})::int published_today,
          count(*) filter (where status = 'PUBLISHED' and published_at >= now() - interval '7 days')::int published_week,
          count(*) filter (where status in ('SUBMITTED', 'IN_REVIEW'))::int waiting,
          count(*) filter (where status = 'PUBLISHED' and source_type = 'CITIZEN')::int by_journalists,
          coalesce(sum(view_count) filter (where status = 'PUBLISHED'), 0)::int views,
          coalesce(sum(like_count) filter (where status = 'PUBLISHED'), 0)::int likes,
          coalesce(sum(share_count) filter (where status = 'PUBLISHED'), 0)::int shares,
          coalesce(sum(comment_count) filter (where status = 'PUBLISHED'), 0)::int comments
        from articles`),
      this.one(sql`
        select count(*)::int total, count(*) filter (where read_at >= ${TODAY_START})::int "today",
          count(distinct user_id) filter (where read_at >= now() - interval '7 days')::int readers_week
        from read_events`),
      this.rows(sql`
        with days as (select generate_series(${TODAY} - 29, ${TODAY}, interval '1 day')::date d)
        select to_char(days.d, 'YYYY-MM-DD') "day",
          (select count(*)::int from users u where u.deleted_at is null and u.role = 'READER'
             and (u.created_at at time zone 'Asia/Kolkata')::date = days.d) new_users,
          (select count(*)::int from app_devices x where x.subject like 'guest:%' and coalesce(x.platform, 'android') <> 'web'
             and (x.first_seen at time zone 'Asia/Kolkata')::date = days.d) installs,
          (select count(distinct a.subject)::int from app_active_days a join app_devices d on d.subject = a.subject
             where a.day = days.d and ${NOT_WEB}) active,
          (select count(*)::int from articles ar where ar.status = 'PUBLISHED'
             and (ar.published_at at time zone 'Asia/Kolkata')::date = days.d) published
        from days order by days.d`),
      this.rows(sql`
        select a.id, a.slug, a.view_count views, a.like_count likes, a.share_count shares, a.comment_count comments, a.published_at,
          coalesce(te.headline, en.headline) headline, u.name author,
          (select string_agg(l.name_en, ', ') from article_locations al join locations l on l.id = al.location_id where al.article_id = a.id) places
        from articles a
        left join article_translations te on te.article_id = a.id and te.language = 'te'
        left join article_translations en on en.article_id = a.id and en.language = 'en'
        left join users u on u.id = a.author_id
        where a.status = 'PUBLISHED' and a.published_at >= now() - interval '7 days'
        order by a.view_count desc, a.published_at desc limit 8`),
      this.rows(sql`
        select id, name, phone, contributor_level level, approved_posts, points from users
        where deleted_at is null and contributor_level is not null order by approved_posts desc, points desc limit 5`),
      this.one(sql`select min(first_seen) "at" from app_devices`),
    ]);
    return {
      trackingSince: since?.at ?? null,
      app: { ...app, active, versions },
      users: { ...users, languages: langs, districts, noPlace: noPlace.n },
      content: { ...content, reads },
      series, topStories: top, topJournalists,
      playConsoleUrl: 'https://play.google.com/console/u/0/developers/7550592408231150428/app/4974394582205317704/statistics',
    };
  }

  private userSelect(where: SQL, order: SQL, limit: number, offset: number) {
    return sql`
      select u.id, u.name, u.phone, u.email, u.username, u.role, u.status, u.language, u.contributor_level,
        u.points, u.approved_posts, u.created_at, u.notify_breaking, u.notify_district,
        greatest(ad.last_seen, rt.last_login, re.last_read) last_active, rt.last_login, rt.logins::int,
        ad.platform, ad.app_version, ad.first_seen app_first_seen,
        (select string_agg(l.name_en || case when l.type in ('STATE', 'DISTRICT') or dist.id is null then '' else ' (' || dist.name_en || ')' end,
                 ', ' order by ul.is_primary desc, l.name_en)
           from user_locations ul join locations l on l.id = ul.location_id
           left join lateral (select x.id, x.name_en from locations x where x.type = 'DISTRICT' and l.path like '%/' || x.id || '/%' limit 1) dist on true
           where ul.user_id = u.id) places,
        (select count(*)::int from read_events r where r.user_id = u.id) reads,
        (select count(*)::int from likes x where x.user_id = u.id) likes,
        (select count(*)::int from bookmarks x where x.user_id = u.id) bookmarks,
        (select count(*)::int from comments x where x.user_id = u.id) comments,
        (select count(*)::int from articles x where x.author_id = u.id) stories,
        (select count(*)::int from app_active_days a where a.subject = u.id::text) days_active
      from users u
      left join app_devices ad on ad.subject = u.id::text
      left join lateral (select max(created_at) last_login, count(*) logins from refresh_tokens where user_id = u.id) rt on true
      left join lateral (select max(read_at) last_read from read_events where user_id = u.id) re on true
      where ${where}
      order by ${order}
      limit ${limit} offset ${offset}`;
  }

  async users(q: UsersQuery) {
    const parts: SQL[] = [sql`u.deleted_at is null`, sql`(u.password_hash is not null or u.phone is not null)`];
    const kind = q.kind ?? 'all';
    if (kind === 'readers') parts.push(sql`u.role = 'READER' and u.contributor_level is null`);
    if (kind === 'journalists') parts.push(sql`u.contributor_level is not null`);
    if (kind === 'staff') parts.push(sql`u.role <> 'READER'`);
    if (kind === 'suspended') parts.push(sql`u.status = 'SUSPENDED'`);
    if (q.q?.trim()) {
      const like = `%${q.q.trim().replace(/[%_\\]/g, (c) => '\\' + c)}%`;
      const digits = q.q.replace(/\D/g, '');
      parts.push(sql`(u.name ilike ${like} or u.email ilike ${like} or u.username ilike ${like}${digits.length >= 4 ? sql` or u.phone like ${'%' + digits + '%'}` : sql``})`);
    }
    if (q.districtId) parts.push(sql`exists (select 1 from user_locations ul join locations l on l.id = ul.location_id
      where ul.user_id = u.id and l.path like ${'%/' + q.districtId + '/%'})`);
    const where = sql.join(parts, sql` and `);
    const order = {
      new: sql`u.created_at desc`,
      active: sql`last_active desc nulls last`,
      name: sql`u.name asc nulls last`,
      points: sql`u.points desc, u.approved_posts desc`,
      reads: sql`reads desc`,
    }[q.sort ?? 'new']!;
    const limit = q.all ? 10_000 : q.limit ?? 50;
    const page = q.all ? 1 : q.page ?? 1;
    const [items, total] = await Promise.all([
      this.rows(this.userSelect(where, order, limit, (page - 1) * limit)),
      this.one(sql`select count(*)::int n from users u where ${where}`),
    ]);
    return { total: total.n, page, limit, items };
  }

  async user(id: string) {
    const [base] = await this.rows(this.userSelect(sql`u.id = ${id}`, sql`u.id`, 1, 0));
    if (!base) throw new NotFoundException('Person not found');
    const [places, sections, readsList, commentsList, stories, application, sessions] = await Promise.all([
      this.rows(sql`
        select l.name_en name, l.type, ul.is_primary primary, dist.name_en district from user_locations ul join locations l on l.id = ul.location_id
        left join lateral (select x.name_en from locations x where x.type = 'DISTRICT' and l.path like '%/' || x.id || '/%' limit 1) dist on true
        where ul.user_id = ${id} order by ul.is_primary desc, l.name_en`),
      this.rows(sql`select c.name_en name from user_categories uc join categories c on c.id = uc.category_id where uc.user_id = ${id} order by c.sort_order`),
      this.rows(sql`
        select r.read_at, a.slug, coalesce(te.headline, en.headline) headline from read_events r join articles a on a.id = r.article_id
        left join article_translations te on te.article_id = a.id and te.language = 'te'
        left join article_translations en on en.article_id = a.id and en.language = 'en'
        where r.user_id = ${id} order by r.read_at desc limit 10`),
      this.rows(sql`
        select c.body, c.status, c.created_at, coalesce(te.headline, en.headline) headline from comments c
        left join article_translations te on te.article_id = c.article_id and te.language = 'te'
        left join article_translations en on en.article_id = c.article_id and en.language = 'en'
        where c.user_id = ${id} order by c.created_at desc limit 5`),
      this.rows(sql`
        select a.id, a.slug, a.status, a.created_at, a.published_at, a.view_count views, a.like_count likes, coalesce(te.headline, en.headline) headline
        from articles a
        left join article_translations te on te.article_id = a.id and te.language = 'te'
        left join article_translations en on en.article_id = a.id and en.language = 'en'
        where a.author_id = ${id} order by a.created_at desc limit 10`),
      this.one(sql`
        select j.status, j.created_at, j.reviewed_at, j.note, l.name_en place from journalist_applications j
        join locations l on l.id = j.location_id where j.user_id = ${id} order by j.created_at desc limit 1`),
      this.one(sql`
        select count(*) filter (where revoked_at is null and expires_at > now())::int active,
          max(created_at) last_login,
          (array_agg(method order by created_at desc))[1] last_method
        from refresh_tokens where user_id = ${id}`),
    ]);
    return { ...base, placesList: places, sections: sections.map((s) => s.name), recentReads: readsList, recentComments: commentsList, stories, application: application ?? null, sessions };
  }

  async setStatus(id: string, status: 'ACTIVE' | 'SUSPENDED', actor: AuthUser, ip: string) {
    const u = await this.one<{ id: string; role: string; status: string }>(sql`select id, role, status from users where id = ${id} and deleted_at is null`);
    if (!u) throw new NotFoundException('Person not found');
    if (u.role !== 'READER') throw new BadRequestException('Newsroom staff and sub-admins are blocked from the Sub-admins tab.');
    if (u.status === status) return { id, status };
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`update users set status = ${status}, updated_at = now() where id = ${id}`);
      if (status === 'SUSPENDED') await tx.execute(sql`update refresh_tokens set revoked_at = now() where user_id = ${id} and revoked_at is null`);
      await this.audit.log({ actorId: actor.id, action: status === 'SUSPENDED' ? 'user.suspend' : 'user.activate', entity: 'user', entityId: id, ip }, tx as unknown as Db);
    });
    return { id, status };
  }
}

@Controller('admin')
@Roles('SUPER_ADMIN')
export class DashboardController {
  constructor(private readonly svc: DashboardService) {}
  @Get('dashboard') dashboard() { return this.svc.dashboard(); }
  @Get('users') users(@Query() q: UsersQuery) { return this.svc.users(q); }
  @Get('users/:id') user(@Param('id', ParseUUIDPipe) id: string) { return this.svc.user(id); }
  @Patch('users/:id/status') status(@Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) {
    return this.svc.setStatus(id, dto.status, u, ip);
  }
}

@Global()
@Module({
  providers: [ActivityService, DashboardService],
  controllers: [DashboardController],
  exports: [ActivityService],
})
export class ActivityModule {}
