/**
 * Phone notifications (Android, through Google Firebase Cloud Messaging).
 *
 *   PUT /me/push-token   { token, platform }   the app sends its notification address after the person allows notifications
 *
 *   GET/PUT/DELETE /admin/push(/key)   master admin: see status, upload the Firebase key file (checked with Google, stored encrypted)
 *
 * The server needs the Firebase service-account key: FCM_SERVICE_ACCOUNT in the environment, or uploaded on the admin page.
 * Without it nothing is sent and nothing breaks — the app still shows the news the next time it is opened.
 * The key never leaves the server.
 */
import { BadRequestException, Body, Controller, Delete, Get, Global, HttpCode, Injectable, Logger, Module, Put } from '@nestjs/common';
import { IsIn, IsString, Matches, MaxLength } from 'class-validator';
import { createCipheriv, createDecipheriv, createHash, createSign, randomBytes } from 'crypto';
import { sql } from 'drizzle-orm';
import { Db, InjectDb } from '../db/db.module';
import { AuthUser, ClientIp, CurrentUser, Public, Roles } from '../common/auth.decorators';
import { AuditService } from '../audit/audit.module';
import { config } from '../config';

type Account = { project_id: string; client_email: string; private_key: string };
const SECRET = 'fcm_service_account';

class KeyDto { @IsString() @MaxLength(10_000) json: string; }

class TokenDto {
  @IsString() @MaxLength(400) @Matches(/^[\w:\-.]+$/) token: string;
  @IsIn(['android', 'ios']) platform: 'android' | 'ios';
}

export interface PushMessage { title: string; body: string; data?: Record<string, string> }

@Injectable()
export class PushService {
  private readonly log = new Logger('Push');
  private access: { token: string; exp: number; email: string } | null = null;
  constructor(@InjectDb() private readonly db: Db, private readonly audit: AuditService) {}

  private cryptoKey() { return createHash('sha256').update(`mavy-push|${config.jwtAccessSecret}`).digest(); }
  private parse(raw: string): Account | null {
    try {
      const a = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
      return a?.project_id && a?.client_email && /PRIVATE KEY/.test(a?.private_key ?? '') ? a : null;
    } catch { return null; }
  }
  /** The Firebase key: from the server environment, else the one the master admin uploaded (stored encrypted). */
  private async account(): Promise<Account | null> {
    const env = process.env.FCM_SERVICE_ACCOUNT?.trim();
    if (env) return this.parse(env);
    const row = (await this.db.execute(sql`select ciphertext, iv, tag from auto_news_secrets where name = ${SECRET}`)).rows[0] as any;
    if (!row) return null;
    try {
      const d = createDecipheriv('aes-256-gcm', this.cryptoKey(), Buffer.from(row.iv, 'base64'));
      d.setAuthTag(Buffer.from(row.tag, 'base64'));
      return this.parse(Buffer.concat([d.update(Buffer.from(row.ciphertext, 'base64')), d.final()]).toString('utf8'));
    } catch { this.log.error('Saved Firebase key could not be read. Please upload it again.'); return null; }
  }

  async info() {
    const a = await this.account();
    const counts = (await this.db.execute(sql`select count(*)::int phones, count(*) filter (where user_id is not null)::int logged_in from push_tokens where failures < 5`)).rows[0] as any;
    return { configured: !!a, where: process.env.FCM_SERVICE_ACCOUNT ? 'server' : a ? 'saved' : null, project: a?.project_id ?? null, account: a?.client_email ?? null, ...counts };
  }

  /** Check the key with Google (sign-in only, nothing is sent), then keep it encrypted. */
  async saveKey(raw: string, actorId: string, ip?: string) {
    const a = this.parse(raw);
    if (!a) throw new BadRequestException('This is not a Firebase key file. In Firebase → Project settings → Service accounts, press "Generate new private key" and choose that file.');
    this.access = null;
    try { await this.accessToken(a); } catch { throw new BadRequestException('Google did not accept this key. Generate a new private key in Firebase and try again.'); }
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.cryptoKey(), iv);
    const ct = Buffer.concat([c.update(JSON.stringify(a), 'utf8'), c.final()]);
    await this.db.execute(sql`
      insert into auto_news_secrets (name, ciphertext, iv, tag, last4, updated_by, updated_at)
      values (${SECRET}, ${ct.toString('base64')}, ${iv.toString('base64')}, ${c.getAuthTag().toString('base64')}, ${a.client_email.slice(0, 4)}, ${actorId}, now())
      on conflict (name) do update set ciphertext = excluded.ciphertext, iv = excluded.iv, tag = excluded.tag, last4 = excluded.last4, updated_by = excluded.updated_by, updated_at = now()`);
    await this.audit.log({ actorId, action: 'push.key_saved', entity: 'push', entityId: a.project_id, ip });
    return this.info();
  }
  async removeKey(actorId: string, ip?: string) {
    await this.db.execute(sql`delete from auto_news_secrets where name = ${SECRET}`);
    this.access = null;
    await this.audit.log({ actorId, action: 'push.key_removed', entity: 'push', ip });
    return this.info();
  }

  async saveToken(user: AuthUser, token: string, platform: string) {
    await this.db.execute(sql`
      insert into push_tokens (token, subject, user_id, platform) values (${token}, ${user.id}, ${user.guest ? null : user.id}, ${platform})
      on conflict (token) do update set subject = excluded.subject, user_id = excluded.user_id, platform = excluded.platform, updated_at = now(), failures = 0`);
  }

  /** Google sign-in for the server: a short-lived access token made from the service-account key. */
  private async accessToken(acc: { client_email: string; private_key: string }) {
    if (this.access && this.access.email === acc.client_email && this.access.exp > Date.now() + 60_000) return this.access.token;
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
    this.access = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000, email: acc.client_email };
    return this.access.token;
  }

  /** Send to every phone of one person. Never throws: a failed notification must not undo an approval. */
  async toUser(userId: string, msg: PushMessage) {
    try {
      const acc = await this.account();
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

@Controller('admin/push')
@Roles('SUPER_ADMIN')
export class PushAdminController {
  constructor(private readonly push: PushService) {}
  @Get() info() { return this.push.info(); }
  @Put('key') save(@Body() dto: KeyDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.push.saveKey(dto.json, u.id, ip); }
  @Delete('key') remove(@CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.push.removeKey(u.id, ip); }
}

@Global()
@Module({ providers: [PushService], controllers: [PushController, PushAdminController], exports: [PushService] })
export class PushModule {}
