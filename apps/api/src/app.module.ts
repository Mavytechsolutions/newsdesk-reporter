import { JournalistsModule } from './journalists/journalists.module';
import { WalletModule } from './wallet/wallet.module';
import { AutoNewsModule } from './auto-news/auto-news.module';
import { ActivityModule } from './activity/activity.module';
import { PushModule } from './push/push.module';
import { SmsModule } from './auth/sms/fast2sms';
import { AdsModule } from './ads/ads.module';
import { AppVersionModule } from './push/app-version';
import { UpdatesModule } from './updates/updates.module';
import { Controller, Get, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { Pool } from 'pg';
import { DbModule, PG_POOL } from './db/db.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { AuthGuard } from './common/auth.guard';
import { UsersModule } from './users/users.module';
import { StaffModule } from './staff/staff.module';
import { LocationsModule } from './locations/locations.module';
import { CategoriesModule } from './categories/categories.module';
import { ArticlesModule } from './articles/articles.module';
import { FeedModule } from './articles/feed.module';
import { CommunityModule } from './articles/community.module';
import { SiteModule } from './site/site.module';
import { MediaModule } from './media/media.module';
import { Public } from './common/auth.decorators';
import { posterSelfCheck } from './site/poster';

@Controller('health')
@Public()
class HealthController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}
  @Get() async health() {
    try {
      await this.pool.query('select 1');
      return { status: 'ok', database: 'ok', time: new Date().toISOString() };
    } catch {
      throw new ServiceUnavailableException({ status: 'error', database: 'down' });
    }
  }
  /** Can the server draw news posters (Telugu text)? */
  @Get('poster') async poster() {
    try { return { status: 'ok', ...(await posterSelfCheck()) }; } catch (e) { return { status: 'error', error: String(e) }; }
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    DbModule, AuditModule, ActivityModule, PushModule, SmsModule, AdsModule, AppVersionModule, UpdatesModule, AuthModule, LocationsModule, CategoriesModule, UsersModule, StaffModule, JournalistsModule, WalletModule, ArticlesModule, FeedModule, CommunityModule, SiteModule, MediaModule, AutoNewsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
