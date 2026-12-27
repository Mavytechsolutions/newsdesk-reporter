/**
 * Journalist wallet.
 *  1. Points → wallet: the journalist moves their points into the wallet at today's rate (e.g. 2 points = ₹1).
 *  2. Wallet → withdrawal: they ask for money to their UPI (UPI ID + name on the account). The amount is held at once.
 *  3. The office (Super Admin / Managing Editor) pays from its own UPI app and marks it Paid with the UPI reference,
 *     or rejects it with a reason — the money goes back to the wallet.
 * The office can change points per story, double points, the rate and the minimum withdrawal any time.
 * No money is moved by the app itself.
 */
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { and, desc, eq, sql } from 'drizzle-orm';
import { Db, InjectDb } from '../db/db.module';
import { users, walletTxns, withdrawals } from '../db/schema';
import { AuthUser, ClientIp, CurrentUser, Roles } from '../common/auth.decorators';
import { PushService } from '../push/push.module';
import { AuditService } from '../audit/audit.module';
import { PointRules, getRules, paiseFor, saveRules } from '../journalists/points';

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

class ClaimDto {
  /** how many points to move; all of them when left out */
  @IsOptional() @IsInt() @Min(1) points?: number;
}
class WithdrawDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(1) @Max(1_000_000) amountRupees!: number;
  /** UPI ID like name@okhdfc, or a 10-digit UPI phone number */
  @IsString() @Matches(/^([a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,64}|[6-9]\d{9})$/, { message: 'Enter a correct UPI ID (like name@okhdfc) or 10-digit UPI phone number' })
  upiId!: string;
  @IsString() @MinLength(3) @MaxLength(80) upiName!: string;
}
class PerPostDto {
  @IsInt() @Min(0) @Max(10_000) JUNIOR!: number;
  @IsInt() @Min(0) @Max(10_000) JOURNALIST!: number;
  @IsInt() @Min(0) @Max(10_000) SENIOR!: number;
}
class RulesDto {
  @ValidateNested() @Type(() => PerPostDto) perPost!: PerPostDto;
  @IsInt() @Min(1) @Max(10) multiplier!: number;
  @IsInt() @Min(1) @Max(1000) pointsPerRupee!: number;
  @IsInt() @Min(1) @Max(100_000) minWithdrawRupees!: number;
}
class PaidDto { @IsString() @MinLength(6) @MaxLength(40) utr!: string; }
class RejectDto { @IsString() @MinLength(3) @MaxLength(300) reason!: string; }
class ListDto { @IsOptional() @IsIn(['PENDING', 'PAID', 'REJECTED']) status?: 'PENDING' | 'PAID' | 'REJECTED'; }

@Injectable()
export class WalletService {
  constructor(@InjectDb() private readonly db: Db, private readonly push: PushService, private readonly audit: AuditService) {}

  private async journalist(userId: string) {
    const [u] = await this.db.select({ level: users.contributorLevel, suspendedAt: users.contributorSuspendedAt, name: users.name })
      .from(users).where(eq(users.id, userId));
    if (!u?.level) throw new ForbiddenException('Only MAVY NEWS journalists have a wallet');
    if (u.suspendedAt) throw new ForbiddenException('Your journalist account is suspended. Please contact the MAVY NEWS office.');
    return u;
  }

  /** The journalist's wallet screen. */
  async mine(userId: string) {
    const rules = await getRules(this.db);
    const [u] = await this.db.select({ points: users.points, wallet: users.walletPaise, level: users.contributorLevel }).from(users).where(eq(users.id, userId));
    const history = await this.db.select().from(walletTxns).where(eq(walletTxns.userId, userId)).orderBy(desc(walletTxns.createdAt)).limit(30);
    const requests = await this.db.select().from(withdrawals).where(eq(withdrawals.userId, userId)).orderBy(desc(withdrawals.createdAt)).limit(20);
    const last = requests[0];
    return {
      points: Math.max(0, u.points),
      pointsValuePaise: paiseFor(rules, Math.max(0, u.points)),
      walletPaise: u.wallet,
      pointsPerRupee: rules.pointsPerRupee,
      minWithdrawPaise: rules.minWithdrawRupees * 100,
      pending: requests.find((r) => r.status === 'PENDING') ?? null,
      lastUpi: last ? { upiId: last.upiId, upiName: last.upiName } : null,
      history,
      withdrawals: requests,
    };
  }

  /** Points → wallet at today's rate. */
  async claim(user: AuthUser, dto: ClaimDto, ip: string) {
    await this.journalist(user.id);
    const rules = await getRules(this.db);
    const out = await this.db.transaction(async (tx) => {
      const [u] = await tx.select({ points: users.points, wallet: users.walletPaise }).from(users).where(eq(users.id, user.id)).for('update');
      const have = Math.max(0, u.points);
      const points = dto.points ?? have;
      if (!have) throw new BadRequestException('You have no points to move yet');
      if (points > have) throw new BadRequestException(`You have only ${have} points`);
      const paise = paiseFor(rules, points);
      if (paise < 1) throw new BadRequestException(`Move at least ${rules.pointsPerRupee} points (= ₹1)`);
      const balance = u.wallet + paise;
      await tx.update(users).set({ points: sql`${users.points} - ${points}`, walletPaise: balance, updatedAt: new Date() }).where(eq(users.id, user.id));
      await tx.insert(walletTxns).values({ userId: user.id, type: 'CLAIM', points, amountPaise: paise, balancePaise: balance, pointsPerRupee: rules.pointsPerRupee });
      await this.audit.log({ actorId: user.id, action: 'wallet.claim', entity: 'user', entityId: user.id, ip, metadata: { points, paise, rate: rules.pointsPerRupee } }, tx as unknown as Db);
      return { points, paise, balance };
    });
    return { moved: out.points, addedPaise: out.paise, walletPaise: out.balance };
  }

  /** Wallet → UPI request. The amount is held straight away; one request at a time. */
  async withdraw(user: AuthUser, dto: WithdrawDto, ip: string) {
    const who = await this.journalist(user.id);
    const rules = await getRules(this.db);
    const paise = Math.round(dto.amountRupees * 100);
    if (paise < rules.minWithdrawRupees * 100) throw new BadRequestException(`The smallest withdrawal is ₹${rules.minWithdrawRupees}`);
    const w = await this.db.transaction(async (tx) => {
      const [u] = await tx.select({ wallet: users.walletPaise }).from(users).where(eq(users.id, user.id)).for('update');
      const [open] = await tx.select({ id: withdrawals.id }).from(withdrawals).where(and(eq(withdrawals.userId, user.id), eq(withdrawals.status, 'PENDING')));
      if (open) throw new ConflictException('You already have a withdrawal waiting. Please wait until the office pays it.');
      if (paise > u.wallet) throw new BadRequestException(`Your wallet has only ${rupees(u.wallet)}`);
      const balance = u.wallet - paise;
      const [w] = await tx.insert(withdrawals).values({ userId: user.id, amountPaise: paise, upiId: dto.upiId.trim(), upiName: dto.upiName.trim() }).returning();
      await tx.update(users).set({ walletPaise: balance, updatedAt: new Date() }).where(eq(users.id, user.id));
      await tx.insert(walletTxns).values({ userId: user.id, type: 'WITHDRAW', amountPaise: -paise, balancePaise: balance, withdrawalId: w.id });
      await this.audit.log({ actorId: user.id, action: 'wallet.withdraw', entity: 'withdrawal', entityId: w.id, ip, metadata: { paise } }, tx as unknown as Db);
      return w;
    });
    void this.push.toStaff({
      title: '💰 డబ్బు విత్‌డ్రా అభ్యర్థన / Withdrawal request',
      body: `${who.name ?? 'Journalist'} · ${rupees(paise)} · UPI ${w.upiId}`,
      data: { screen: 'AdminWithdrawals' },
    }, null);
    return w;
  }

  // ---- office ----
  async list(status?: 'PENDING' | 'PAID' | 'REJECTED') {
    const rows = await this.db.select({
      w: withdrawals, name: users.name, phone: users.phone, level: users.contributorLevel, approvedPosts: users.approvedPosts, photoUrl: users.photoUrl,
    }).from(withdrawals).innerJoin(users, eq(users.id, withdrawals.userId))
      .where(status ? eq(withdrawals.status, status) : undefined)
      .orderBy(status === 'PENDING' ? withdrawals.createdAt : desc(withdrawals.createdAt)).limit(100);
    const [{ n, paise }] = await this.db.select({ n: sql<number>`count(*)::int`, paise: sql<number>`coalesce(sum(${withdrawals.amountPaise}),0)::int` })
      .from(withdrawals).where(eq(withdrawals.status, 'PENDING'));
    return { items: rows.map((r) => ({ ...r.w, name: r.name, phone: r.phone, level: r.level, approvedPosts: r.approvedPosts, photoUrl: r.photoUrl })), pendingCount: n, pendingPaise: paise };
  }

  private async decide(id: string, actor: AuthUser, ip: string, to: 'PAID' | 'REJECTED', utr: string | null, note: string | null) {
    const w = await this.db.transaction(async (tx) => {
      const [w] = await tx.select().from(withdrawals).where(eq(withdrawals.id, id)).for('update');
      if (!w) throw new NotFoundException('Withdrawal not found');
      if (w.status !== 'PENDING') throw new ConflictException(`This withdrawal is already ${w.status === 'PAID' ? 'paid' : 'rejected'}`);
      await tx.update(withdrawals).set({ status: to, utr, note, decidedBy: actor.id, decidedAt: new Date() }).where(eq(withdrawals.id, id));
      if (to === 'REJECTED') {
        const [u] = await tx.update(users).set({ walletPaise: sql`${users.walletPaise} + ${w.amountPaise}`, updatedAt: new Date() })
          .where(eq(users.id, w.userId)).returning({ wallet: users.walletPaise });
        await tx.insert(walletTxns).values({ userId: w.userId, type: 'REFUND', amountPaise: w.amountPaise, balancePaise: u.wallet, withdrawalId: w.id });
      }
      await this.audit.log({ actorId: actor.id, action: `wallet.${to === 'PAID' ? 'paid' : 'rejected'}`, entity: 'withdrawal', entityId: id, ip, metadata: { paise: w.amountPaise, utr, note } }, tx as unknown as Db);
      return w;
    });
    void this.push.toUser(w.userId, to === 'PAID'
      ? { title: `✅ ${rupees(w.amountPaise)} మీ UPIకి పంపాము / Paid`, body: `UPI ${w.upiId} · Ref ${utr}`, data: { screen: 'Wallet' } }
      : { title: `❌ విత్‌డ్రా తిరస్కరించబడింది / Withdrawal rejected`, body: `${rupees(w.amountPaise)} మీ వాలెట్‌కు తిరిగి వచ్చింది. ${note}`, data: { screen: 'Wallet' } });
    const [after] = await this.db.select().from(withdrawals).where(eq(withdrawals.id, id));
    return after;
  }
  paid(id: string, dto: PaidDto, actor: AuthUser, ip: string) { return this.decide(id, actor, ip, 'PAID', dto.utr.trim(), null); }
  reject(id: string, dto: RejectDto, actor: AuthUser, ip: string) { return this.decide(id, actor, ip, 'REJECTED', null, dto.reason.trim()); }

  rules() { return getRules(this.db); }
  async setRules(dto: RulesDto, actor: AuthUser, ip: string) {
    const before = await getRules(this.db);
    const rules: PointRules = { perPost: { ...dto.perPost }, multiplier: dto.multiplier, pointsPerRupee: dto.pointsPerRupee, minWithdrawRupees: dto.minWithdrawRupees };
    await saveRules(this.db, rules);
    await this.audit.log({ actorId: actor.id, action: 'wallet.rules', entity: 'settings', entityId: actor.id, ip, metadata: { before, after: rules } });
    return rules;
  }
}

@Controller('journalist/wallet')
class WalletController {
  constructor(private readonly svc: WalletService) {}
  @Get() mine(@CurrentUser() u: AuthUser) { return this.svc.mine(u.id); }
  @Post('claim') claim(@Body() dto: ClaimDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.svc.claim(u, dto, ip); }
  @Post('withdraw') withdraw(@Body() dto: WithdrawDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.svc.withdraw(u, dto, ip); }
}

/** Money: only the main office (Super Admin, Managing Editor). */
@Controller('admin/wallet')
@Roles('SUPER_ADMIN', 'MANAGING_EDITOR')
class WalletAdminController {
  constructor(private readonly svc: WalletService) {}
  @Get('withdrawals') list(@Query() q: ListDto) { return this.svc.list(q.status); }
  @Post('withdrawals/:id/paid') paid(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PaidDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.svc.paid(id, dto, u, ip); }
  @Post('withdrawals/:id/reject') reject(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.svc.reject(id, dto, u, ip); }
  @Get('rules') rules() { return this.svc.rules(); }
  @Put('rules') setRules(@Body() dto: RulesDto, @CurrentUser() u: AuthUser, @ClientIp() ip: string) { return this.svc.setRules(dto, u, ip); }
}

@Module({ controllers: [WalletController, WalletAdminController], providers: [WalletService] })
export class WalletModule {}
