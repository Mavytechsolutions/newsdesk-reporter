/**
 * Phone notifications (Android, through Google Firebase Cloud Messaging).
 *
 *   PUT /me/push-token   { token, platform }   the app sends its notification address after the person allows notifications
 *
 * The server needs the Firebase service-account key in the environment (FCM_SERVICE_ACCOUNT = the JSON, or base64 of it).
 * Without it nothing is sent and nothing breaks — the app still shows the news the next time it is opened.
 * The key never leaves the server.
 */
import { Body, Controller, Global, HttpCode, Injectable, Logger, Module, Put } from '@nestjs/common';
import { IsIn, IsString, Matches, MaxLength } from 'class-validator';
import { createSign } from 'crypto';
import { sql } from 'drizzle-orm';
import { Db, InjectDb } from '../db/db.module';
import { AuthUser, CurrentUser, Public } from '../common/auth.decorators';

class TokenDto {
  @IsString() @MaxLength(400) @Matches(/^[\w:\-.]+$/) token: string;
  @IsIn(['android', 'ios']) platform: 'android' | 'ios';
}

export interface PushMessage { title: string; body: string; data?: Record<string, string> }

@Injectable()
export class PushService {
  private readonly log = new Logger('Push');
  private access: { token: string; exp: number } | null = null;
  constructor(@InjectDb() private readonly db: Db) {}

  private account(): { project_id: string; client_email: string; private_key: string } | null {
    const raw = process.env.FCM_SERVICE_ACCOUNT?.trim();
    if (!raw) return null;
    try { return JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')); } catch { this.log.warn('FCM_SERVICE_ACCOUNT is not valid JSON'); return null; }
  }
  get configured() { return !!this.account(); }

  async saveToken(user: AuthUser, token: string, platform: string) {
    await this.db.execute(sql`
      insert into push_tokens (token, subject, user_id, platform) values (${token}, ${user.id}, ${user.guest ? null : user.id}, ${platform})
      on conflict (token) do update set subject = excluded.subject, user_id = excluded.user_id, platform = excluded.platform, updated_at = now(), failures = 0`);
  }

  /** Google sign-in for the server: a short-lived access token made from the service-account key. */
  private async accessToken(acc: { client_email: string; private_key: string }) {
    if (this.access && this.access.exp > Date.now() + 60_000) return this.access.token;
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: acc.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
    const sig = createSign('RSA-SHA256').update(unsigned).sign(acc.private_key).toString('base64url');
    const res = await fetch(process.env.FCM_TOKEN_URL ?? 'https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
    });
    if (!res.ok) throw new Error(`Google sign-in failed (${res.status})`);
    const j: any = await res.json();
    this.access = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
    return this.access.token;
  }

  /** Send to every phone of one person. Never throws: a failed notification must not undo an approval. */
  async toUser(userId: string, msg: PushMessage) {
    try {
      const acc = this.account();
      if (!acc) { this.log.log(`not sent (Firebase key not set): ${msg.title}`); return 0; }
      const tokens = (await this.db.execute(sql`select token from push_tokens where user_id = ${userId} and failures < 5`)).rows as { token: string }[];
      if (!tokens.length) return 0;
      const bearer = await this.accessToken(acc);
      const base = process.env.FCM_SEND_URL ?? `https://fcm.googleapis.com/v1/projects/${acc.project_id}/messages:send`;
      let sent = 0;
      for (const { token } of tokens) {
        const res = await fetch(base, {
          method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { token, notification: { title: msg.title, body: msg.body }, data: msg.data ?? {},
            android: { priority: 'HIGH', notification: { channel_id: 'default', sound: 'default' } } } }),
        });
        if (res.ok) { sent++; continue; }
        // phone uninstalled the app or the address changed: stop using it after a few failures
        await this.db.execute(sql`update push_tokens set failures = failures + 1, updated_at = now() where token = ${token}`);
        if (res.status === 404 || res.status === 400) await this.db.execute(sql`delete from push_tokens where token = ${token}`);
      }
      this.log.log(`"${msg.title}" sent to ${sent} of ${tokens.length} phone(s)`);
      return sent;
    } catch (e: any) {
      this.log.warn(`notification failed: ${e.message}`);
      return 0;
    }
  }
}

@Controller('me')
export class PushController {
  constructor(private readonly push: PushService) {}
  /** Guests may send it too (for breaking news later); it is linked to the person once they log in. */
  @Public() @Put('push-token') @HttpCode(200)
  async save(@CurrentUser() u: AuthUser | undefined, @Body() dto: TokenDto) {
    if (!u) return { saved: false };
    await this.push.saveToken(u, dto.token, dto.platform);
    return { saved: true };
  }
}

@Global()
@Module({ providers: [PushService], controllers: [PushController], exports: [PushService] })
export class PushModule {}
