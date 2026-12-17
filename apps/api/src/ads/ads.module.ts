/**
 * Advertisements between stories.
 *
 *   GET    /ads?locationIds=a,b         public: running ads for these places (plus ads for everyone)
 *   POST   /ads/:id/view | /ads/:id/click   public counters (throttled)
 *   GET    /admin/ads                   list with views / taps
 *   POST   /admin/ads                   { advertiser, imageUrl, linkUrl?, cta?, locationId?, startsAt?, endsAt? }
 *   PATCH  /admin/ads/:id               change any of those, or { active }
 *   DELETE /admin/ads/:id
 *
 * The app shows one ad after every 5 stories, clearly marked "Advertisement". Only the master admin and the managing editor manage ads.
 */
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsISO8601, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { sql } from 'drizzle-orm';
import { Db, InjectDb } from '../db/db.module';
import { AuthUser, ClientIp, CurrentUser, Public, Roles } from '../common/auth.decorators';
import { AuditService } from '../audit/audit.module';
import { config } from '../config';

class AdDto {
  @IsString() @MinLength(2) @MaxLength(80) advertiser: string;
  @IsString() @MaxLength(500) imageUrl: string;
  @IsOptional() @IsString() @MaxLength(500) linkUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(30) cta?: string | null;
  @IsOptional() @IsUUID() locationId?: string | null;
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string | null;
}
class AdPatchDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) advertiser?: string;
  @IsOptional() @IsString() @MaxLength(500) imageUrl?: string;
  @IsOptional() @IsString() @MaxLength(500) linkUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(30) cta?: string | null;
  @IsOptional() @IsUUID() locationId?: string | null;
  @IsOptional() @IsISO8601() startsAt?: string;
  @IsOptional() @IsISO8601() endsAt?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;
}
class PublicQuery { @IsOptional() @IsString() @MaxLength(400) locationIds?: string; }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Picture must be one we host (uploaded on the admin page). Link: https, tel: or a 10-digit WhatsApp number. */
function cleanImage(u: string) {
  const v = u.trim();
  if (!v.startsWith(`${config.publicWebUrl}/media/`) && !v.startsWith('/media/')) throw new BadRequestException('Upload the ad picture on the admin page.');
  return v;
}
function cleanLink(u?: string | null) {
  if (u === undefined) return undefined;
  const v = (u ?? '').trim();
  if (!v) return null;
  const digits = v.replace(/[\s+-]/g, '');
  if (/^(91)?[6-9]\d{9}$/.test(digits) && !/^https?:/i.test(v)) return `https://wa.me/${digits.length === 10 ? '91' + digits : digits}`;
  if (/^tel:\+?\d{10,13}$/.test(v.replace(/\s/g, ''))) return v.replace(/\s/g, '');
  if (/^https:\/\/[^\s]+$/i.test(v)) return v;
  throw new BadRequestException('Link must start with https://, or be tel:+91… for a call, or a 10-digit WhatsApp number.');
}

@Injectable()
export class AdsService {
  constructor(@InjectDb() private readonly db: Db, private readonly audit: AuditService) {}
  private async rows<T = any>(q: any): Promise<T[]> { return (await this.db.execute(q)).rows as T[]; }

  async running(locationIds: string[]) {
    const ids = locationIds.filter((x) => UUID.test(x)).slice(0, 10);
    const place = ids.length
      ? sql`or exists (select 1 from locations l where l.id = any(${`{${ids.join(',')}}`}::uuid[]) and l.path like '%/' || a.location_id || '/%')`
      : sql``;
    return this.rows(sql`
      select a.id, a.advertiser, a.image_url "imageUrl", a.link_url "linkUrl", a.cta from ads a
      where a.active and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())
        and (a.location_id is null ${place})
      order by random() limit 10`);
  }

  async count(id: string, what: 'views' | 'clicks') {
    const col = what === 'views' ? sql`views = views + 1` : sql`clicks = clicks + 1`;
    await this.db.execute(sql`update ads set ${col} where id = ${id}`);
    return { ok: true };
  }

  list() {
    return this.rows(sql`
      select a.*, a.image_url "imageUrl", a.link_url "linkUrl", a.starts_at "startsAt", a.ends_at "endsAt", a.location_id "locationId", l.name_en place,
        (a.active and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())) running
      from ads a left join locations l on l.id = a.location_id order by a.created_at desc limit 200`);
  }

  async create(dto: AdDto, u: AuthUser, ip: string) {
    const [row] = await this.rows(sql`
      insert into ads (advertiser, image_url, link_url, cta, location_id, starts_at, ends_at, created_by)
      values (${dto.advertiser.trim()}, ${cleanImage(dto.imageUrl)}, ${cleanLink(dto.linkUrl) ?? null}, ${dto.cta?.trim() || null}, ${dto.locationId ?? null},
        ${dto.startsAt ? new Date(dto.startsAt) : new Date()}, ${dto.endsAt ? new Date(dto.endsAt) : null}, ${u.id})
      returning id`);
    await this.audit.log({ actorId: u.id, action: 'ad.create', entity: 'ad', entityId: row.id, ip });
    return row;
  }

  async update(id: string, dto: AdPatchDto, u: AuthUser, ip: string) {
    const sets: any[] = [sql`updated_at = now()`];
    if (dto.advertiser !== undefined) sets.push(sql`advertiser = ${dto.advertiser.trim()}`);
    if (dto.imageUrl !== undefined) sets.push(sql`image_url = ${cleanImage(dto.imageUrl)}`);
    if (dto.linkUrl !== undefined) sets.push(sql`link_url = ${cleanLink(dto.linkUrl) ?? null}`);
    if (dto.cta !== undefined) sets.push(sql`cta = ${dto.cta?.trim() || null}`);
    if (dto.locationId !== undefined) sets.push(sql`location_id = ${dto.locationId}`);
    if (dto.startsAt !== undefined) sets.push(sql`starts_at = ${new Date(dto.startsAt)}`);
    if (dto.endsAt !== undefined) sets.push(sql`ends_at = ${dto.endsAt ? new Date(dto.endsAt) : null}`);
    if (dto.active !== undefined) sets.push(sql`active = ${dto.active}`);
    const r = await this.rows(sql`update ads set ${sql.join(sets, sql`, `)} where id = ${id} returning id`);
    if (!r.length) throw new NotFoundException('Ad not found');
    await this.audit.log({ actorId: u.id, action: 'ad.update', entity: 'ad', entityId: id, ip });
    return { id };
  }

  async remove(id: string, u: AuthUser, ip: string) {
    await this.db.execute(sql`delete from ads where id = ${id}`);
    await this.audit.log({ actorId: u.id, action: 'ad.delete', entity: 'ad', entityId: id, ip });
    return { ok: true };
  }
}

@Controller()
export class AdsController {
  constructor(private readonly ads: AdsService) {}
  @Public() @Get('ads') running(@Query() q: PublicQuery) { return this.ads.running((q.locationIds ?? '').split(',')); }
  @Public() @Post('ads/:id/view') @HttpCode(200) @Throttle({ default: { limit: 120, ttl: 60_000 } })
  view(@Param('id', ParseUUIDPipe) id: string) { return this.ads.count(id, 'views'); }
  @Public() @Post('ads/:id/click') @HttpCode(200) @Throttle({ default: { limit: 30, ttl: 60_000 } })
  click(@Param('id', ParseUUIDPipe) id: string) { return this.ads.count(id, 'clicks'); }

  @Get('admin/ads') @Roles('SUPER_ADMIN', 'MANAGING_EDITOR') list() { return this.ads.list(); }
  @Post('admin/ads') @Roles('SUPER_ADMIN', 'MANAGING_EDITOR')
  create(@Body() dto: AdDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.ads.create(dto, u, ip); }
  @Patch('admin/ads/:id') @Roles('SUPER_ADMIN', 'MANAGING_EDITOR')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AdPatchDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.ads.update(id, dto, u, ip); }
  @Delete('admin/ads/:id') @Roles('SUPER_ADMIN', 'MANAGING_EDITOR')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.ads.remove(id, u, ip); }
}

@Module({ providers: [AdsService], controllers: [AdsController] })
export class AdsModule {}
