/**
 * Real SMS for login OTPs and admin password-change OTPs, through Fast2SMS — the same service and DLT template the
 * Mavy app already uses (sender MAVY, template 206273, the OTP is the only variable).
 *
 *   GET    /admin/sms        master admin: is SMS on, wallet balance
 *   PUT    /admin/sms/key    { key }  checked with Fast2SMS (balance call, no SMS sent), then stored encrypted
 *   DELETE /admin/sms/key
 *
 * The key can also come from the server environment (FAST2SMS_API_KEY). It is never shown again or sent to any app.
 * Once SMS is on, the testing code (OTP_FIXED_CODE) is ignored: every login gets a real random code by SMS.
 */
import { BadRequestException, Body, Controller, Delete, Get, Global, Injectable, Logger, Module, Put, ServiceUnavailableException } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { sql } from 'drizzle-orm';
import { Db, InjectDb } from '../../db/db.module';
import { AuthUser, ClientIp, CurrentUser, Roles } from '../../common/auth.decorators';
import { AuditService } from '../../audit/audit.module';
import { config } from '../../config';

const SECRET = 'fast2sms_api_key';
const BASE = () => (process.env.FAST2SMS_URL ?? 'https://www.fast2sms.com').replace(/\/$/, '');
const SENDER = () => process.env.FAST2SMS_SENDER ?? 'MAVY';
const TEMPLATE = () => process.env.FAST2SMS_TEMPLATE_ID ?? '206273';

class KeyDto { @IsString() @MinLength(20) @MaxLength(200) key: string; }

@Injectable()
export class SmsService {
  private readonly log = new Logger('SMS');
  private cache: { key: string | null; at: number } | null = null;
  constructor(@InjectDb() private readonly db: Db, private readonly audit: AuditService) {}

  private cryptoKey() { return createHash('sha256').update(`mavy-sms|${config.jwtAccessSecret}`).digest(); }

  private async key(): Promise<string | null> {
    const env = (process.env.FAST2SMS_API_KEY || '').trim();
    if (env) return env;
    if (this.cache && Date.now() - this.cache.at < 60_000) return this.cache.key;
    const row = (await this.db.execute(sql`select ciphertext, iv, tag from auto_news_secrets where name = ${SECRET}`)).rows[0] as any;
    let key: string | null = null;
    if (row) {
      try {
        const d = createDecipheriv('aes-256-gcm', this.cryptoKey(), Buffer.from(row.iv, 'base64'));
        d.setAuthTag(Buffer.from(row.tag, 'base64'));
        key = Buffer.concat([d.update(Buffer.from(row.ciphertext, 'base64')), d.final()]).toString('utf8');
      } catch { this.log.error('Saved SMS key could not be read. Please save it again.'); }
    }
    this.cache = { key, at: Date.now() };
    return key;
  }

  /** true when real SMS can be sent */
  async ready() { return !!(await this.key()); }

  private async wallet(key: string): Promise<string | null> {
    const res = await fetch(`${BASE()}/dev/wallet?authorization=${encodeURIComponent(key)}`).catch(() => null);
    if (!res?.ok) return null;
    const j: any = await res.json().catch(() => null);
    return j?.return ? String(j.wallet ?? '') : null;
  }

  async send(phone: string, code: string) {
    const key = await this.key();
    if (!key) throw new ServiceUnavailableException('SMS is not set up');
    const numbers = phone.replace(/\D/g, '').slice(-10);
    const url = `${BASE()}/dev/bulkV2?authorization=${encodeURIComponent(key)}&route=dlt&sender_id=${SENDER()}&message=${TEMPLATE()}&variables_values=${code}&flash=0&numbers=${numbers}`;
    const res = await fetch(url).catch(() => null);
    const j: any = res ? await res.json().catch(() => null) : null;
    if (!j?.return) {
      this.log.warn(`SMS not sent to ******${numbers.slice(-4)}: ${Array.isArray(j?.message) ? j.message[0] : j?.message ?? res?.status ?? 'no answer'}`);
      throw new ServiceUnavailableException('Could not send the OTP SMS right now. Please try again in a minute.');
    }
  }

  async info() {
    const env = !!(process.env.FAST2SMS_API_KEY || '').trim();
    const key = await this.key();
    const balance = key ? await this.wallet(key) : null;
    return { on: !!key, where: env ? 'server' : key ? 'saved' : null, balance, sender: SENDER(), template: TEMPLATE() };
  }

  async saveKey(raw: string, actorId: string, ip?: string) {
    const key = raw.trim();
    if (!/^[A-Za-z0-9]{20,200}$/.test(key)) throw new BadRequestException('This does not look like a Fast2SMS API key. Copy it again from fast2sms.com → Dev API.');
    if ((await this.wallet(key)) === null) throw new BadRequestException('Fast2SMS did not accept this key. Copy it again from fast2sms.com → Dev API.');
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.cryptoKey(), iv);
    const ct = Buffer.concat([c.update(key, 'utf8'), c.final()]);
    await this.db.execute(sql`
      insert into auto_news_secrets (name, ciphertext, iv, tag, last4, updated_by, updated_at)
      values (${SECRET}, ${ct.toString('base64')}, ${iv.toString('base64')}, ${c.getAuthTag().toString('base64')}, ${key.slice(-4)}, ${actorId}, now())
      on conflict (name) do update set ciphertext = excluded.ciphertext, iv = excluded.iv, tag = excluded.tag, last4 = excluded.last4, updated_by = excluded.updated_by, updated_at = now()`);
    this.cache = null;
    await this.audit.log({ actorId, action: 'sms.key_saved', entity: 'sms', ip });
    return this.info();
  }

  async removeKey(actorId: string, ip?: string) {
    await this.db.execute(sql`delete from auto_news_secrets where name = ${SECRET}`);
    this.cache = null;
    await this.audit.log({ actorId, action: 'sms.key_removed', entity: 'sms', ip });
    return this.info();
  }
}

@Controller('admin/sms')
@Roles('SUPER_ADMIN')
export class SmsAdminController {
  constructor(private readonly sms: SmsService) {}
  @Get() info() { return this.sms.info(); }
  @Put('key') save(@Body() dto: KeyDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.sms.saveKey(dto.key, u.id, ip); }
  @Delete('key') remove(@CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.sms.removeKey(u.id, ip); }
}

@Global()
@Module({ providers: [SmsService], controllers: [SmsAdminController], exports: [SmsService] })
export class SmsModule {}
