/**
 * "Please update the app" — the app asks the server which version is on the Play Store.
 *
 *   GET /app/version                  public: { latest, minimum, storeUrl }
 *   PUT /admin/app-version            master admin: { latest?, minimum? }  (version numbers like 58903)
 *
 * latest  → readers on an older version see "New version available" (with Later), at most once a day.
 * minimum → readers below it must update (no Later) — only for serious problems.
 * Kept in auto_news_secrets-like key/value storage: the app_settings table.
 */
import { Body, Controller, Get, Injectable, Module, Put } from '@nestjs/common';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { sql } from 'drizzle-orm';
import { Db, InjectDb } from '../db/db.module';
import { AuthUser, ClientIp, CurrentUser, Public, Roles } from '../common/auth.decorators';
import { AuditService } from '../audit/audit.module';

class VersionDto {
  @IsOptional() @IsInt() @Min(0) @Max(99_999_999) latest?: number;
  @IsOptional() @IsInt() @Min(0) @Max(99_999_999) minimum?: number;
}
const STORE = 'https://play.google.com/store/apps/details?id=in.mavynews.app';

@Injectable()
export class AppVersionService {
  constructor(@InjectDb() private readonly db: Db, private readonly audit: AuditService) {}
  async get() {
    const rows = (await this.db.execute(sql`select key, value from app_settings where key in ('app_latest', 'app_minimum')`)).rows as any[];
    const v = (k: string) => Number(rows.find((r) => r.key === k)?.value ?? 0);
    return { latest: v('app_latest'), minimum: v('app_minimum'), storeUrl: STORE };
  }
  async set(dto: VersionDto, u: AuthUser, ip: string) {
    for (const [k, val] of [['app_latest', dto.latest], ['app_minimum', dto.minimum]] as const)
      if (val !== undefined) await this.db.execute(sql`insert into app_settings (key, value) values (${k}, ${String(val)}) on conflict (key) do update set value = excluded.value, updated_at = now()`);
    await this.audit.log({ actorId: u.id, action: 'app.version', entity: 'app', ip, metadata: { ...dto } });
    return this.get();
  }
}

@Controller()
export class AppVersionController {
  constructor(private readonly s: AppVersionService) {}
  @Public() @Get('app/version') get() { return this.s.get(); }
  @Put('admin/app-version') @Roles('SUPER_ADMIN') set(@Body() dto: VersionDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.s.set(dto, u, ip); }
}

@Module({ providers: [AppVersionService], controllers: [AppVersionController] })
export class AppVersionModule {}
