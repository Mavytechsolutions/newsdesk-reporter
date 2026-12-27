import { cleanVideo } from '../common/youtube';
import { PushService } from '../push/push.module';
import {
  BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit,
} from '@nestjs/common';
import { and, desc, eq, inArray, lte, ne, or, lt, sql, SQL } from 'drizzle-orm';
import { Db, InjectDb } from '../db/db.module';
import {
  articleLocations, articles, articleStatusHistory, articleTags, articleTranslations, categories, locations,
  staffAssignments, bookmarks, likes, dislikes, ArticleStatus, Language, Role,
  users,
} from '../db/schema';
import { AuthUser } from '../common/auth.decorators';
import { slugify, wordCount } from '../common/text';
import { AuditService } from '../audit/audit.module';
import { isWithinAny, LocationsService } from '../locations/locations.module';
import { Scope, SCOPE_PLACE, scopeFor } from './scope';
import { config } from '../config';
import { canEdit, UNSCOPED_ROLES, WORKFLOW } from './workflow';
import { awardForPublish, revokeForTakedown } from '../journalists/points';
import { CreateArticleDto, NewsroomListQuery, PublicListQuery, TransitionDto, UpdateArticleDto, TranslationDto } from './articles.dto';

const SOURCE_LABELS: Record<string, string> = {
  STAFF: 'MAVY NEWS',
  AGENCY: 'Agency',
  CITIZEN: 'MAVY NEWS citizen journalist — checked by our editors',
  AI_ASSISTED: 'Prepared with AI assistance and reviewed by MAVY NEWS editors',
};

type FullArticle = NonNullable<Awaited<ReturnType<ArticlesService['loadFull']>>>;

const DESK_ROLES = ['SUPER_ADMIN', 'MANAGING_EDITOR', 'DISTRICT_EDITOR', 'SUB_EDITOR', 'MARKETING_MANAGER'];
/** Written by the office rather than a named reporter: admin / editor accounts and the AI desk. */
function deskStory(a: { sourceType: string; author?: { role?: string | null } | null }) {
  return a.sourceType === 'AI_ASSISTED' || DESK_ROLES.includes(a.author?.role ?? '');
}

@Injectable()
export class ArticlesService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Articles');
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly locationsSvc: LocationsService,
    private readonly audit: AuditService,
    private readonly push: PushService,
  ) {}

  // ---------- Scheduler: publish SCHEDULED stories when their time arrives ----------
  onModuleInit() {
    if (config.enableScheduler) this.timer = setInterval(() => this.publishDue().catch((e) => this.log.error(e)), 30_000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async publishDue() {
    const due = await this.db.update(articles).set({ status: 'PUBLISHED', publishedAt: sql`scheduled_at`, updatedAt: new Date() })
      .where(and(eq(articles.status, 'SCHEDULED'), lte(articles.scheduledAt, new Date()))).returning({ id: articles.id });
    for (const a of due) await this.audit.log({ action: 'article.auto_publish', entity: 'article', entityId: a.id });
    return due.length;
  }

  // ---------- Helpers ----------
  private async scopeIds(userId: string) {
    const rows = await this.db.select({ id: staffAssignments.locationId }).from(staffAssignments).where(eq(staffAssignments.staffId, userId));
    return rows.map((r) => r.id);
  }

  private async assertInScope(actor: AuthUser, locationPaths: string[]) {
    if (UNSCOPED_ROLES.includes(actor.role as Role)) return;
    const scope = await this.scopeIds(actor.id);
    if (!scope.length) throw new ForbiddenException('You have no assigned district yet. Ask the Super Admin to assign one.');
    if (!locationPaths.every((p) => isWithinAny(p, scope))) throw new ForbiddenException('This story includes a location outside your assigned area.');
  }

  private validateContent(translations?: TranslationDto[], heroImageUrl?: string | null, heroImageCredit?: string | null) {
    if (translations) {
      const langs = translations.map((t) => t.language);
      if (new Set(langs).size !== langs.length) throw new BadRequestException('Each language can appear only once');
      for (const t of translations)
        if (wordCount(t.summary) > 100) throw new BadRequestException(`The ${t.language === 'te' ? 'Telugu' : 'English'} summary must be 100 words or fewer`);
    }
    if (heroImageUrl && !heroImageCredit) throw new BadRequestException('Add a photo credit for the featured image (copyright requirement)');
  }

  private async assertCategory(id: string) {
    const [c] = await this.db.select().from(categories).where(eq(categories.id, id));
    if (!c || !c.active || c.isVirtual) throw new BadRequestException('Choose a valid news category');
    return c;
  }

  /** National / International news has no place; Local and State news need one. */
  private resolveScope(slug: string, asked: Scope | undefined, locs: { type: string }[]): Scope {
    const scope = scopeFor(slug, asked, locs.map((l) => l.type));
    if ((scope === 'LOCAL' || scope === 'STATE') && !locs.length) throw new BadRequestException('Choose at least one place, or mark the story National / International');
    return scope;
  }

  async loadFull(id: string) {
    return this.db.query.articles.findFirst({
      where: eq(articles.id, id),
      with: {
        translations: true, tags: true,
        locations: { with: { location: true } },
        category: true,
        author: { columns: { id: true, name: true, contributorLevel: true, phone: true, photoUrl: true, role: true } },
      },
    });
  }

  private async require(id: string) {
    const a = await this.loadFull(id);
    if (!a) throw new NotFoundException('Story not found');
    return a;
  }

  // ---------- Newsroom ----------
  async create(dto: CreateArticleDto, actor: AuthUser, ip: string) {
    this.validateContent(dto.translations, dto.heroImageUrl, dto.heroImageCredit);
    const cat = await this.assertCategory(dto.categoryId);
    if (dto.imageOnly && !dto.heroImageUrl) throw new BadRequestException('Add the photo for a photo-only post');
    let locs = await this.locationsSvc.requireAll(dto.locationIds);
    const scope = this.resolveScope(cat.slug, dto.scope, locs);
    if (scope === 'NATIONAL' || scope === 'INTERNATIONAL') locs = [];
    await this.assertInScope(actor, locs.map((l) => l.path));

    const headline = dto.translations.find((t) => t.language === 'en')?.headline ?? dto.translations[0].headline;
    const id = await this.db.transaction(async (tx) => {
      const [a] = await tx.insert(articles).values({
        slug: slugify(headline),
        authorId: actor.id,
        categoryId: dto.categoryId,
        scope,
        imageOnly: dto.imageOnly ?? false,
        isBreaking: dto.isBreaking ?? false,
        isFeatured: dto.isFeatured ?? false,
        sourceType: dto.sourceType ?? 'STAFF',
        sourceName: dto.sourceName,
        heroImageUrl: dto.heroImageUrl,
        heroImageCredit: dto.heroImageCredit,
        youtubeId: cleanVideo(dto.videoUrl) ?? null,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        newsStatus: dto.newsStatus ?? null,
        incidentAt: dto.incidentAt ? new Date(dto.incidentAt) : null,
        incidentTimeKnown: !!dto.incidentTimeKnown,
      }).returning({ id: articles.id });
      await tx.insert(articleTranslations).values(dto.translations.map((t) => ({ ...t, articleId: a.id })));
      if (locs.length) await tx.insert(articleLocations).values([...new Set(locs.map((l) => l.id))].map((locationId) => ({ articleId: a.id, locationId })));
      if (dto.tags?.length) await tx.insert(articleTags).values([...new Set(dto.tags.map((t) => t.trim().toLowerCase()))].map((tag) => ({ articleId: a.id, tag })));
      await this.audit.log({ actorId: actor.id, action: 'article.create', entity: 'article', entityId: a.id, ip }, tx as unknown as Db);
      return a.id;
    });
    return this.require(id);
  }

  async update(id: string, dto: UpdateArticleDto, actor: AuthUser, ip: string) {
    const a = await this.require(id);
    if (!canEdit(a.status, actor.role as Role, a.authorId === actor.id)) throw new ForbiddenException(`This story cannot be edited by you while it is ${a.status}`);
    await this.assertInScope(actor, a.locations.map((l) => l.location.path));
    if (a.status === 'PUBLISHED' && !dto.correctionNote) throw new BadRequestException('Editing a published story needs a correctionNote');
    this.validateContent(dto.translations, dto.heroImageUrl ?? a.heroImageUrl, dto.heroImageCredit ?? a.heroImageCredit);
    const cat = dto.categoryId ? await this.assertCategory(dto.categoryId) : a.category;
    let newLocs = dto.locationIds ? await this.locationsSvc.requireAll(dto.locationIds) : undefined;
    let scope: Scope | undefined;
    if (dto.categoryId || dto.locationIds || dto.scope) {
      scope = this.resolveScope(cat.slug, dto.scope ?? (dto.locationIds ? undefined : (a.scope as Scope)), newLocs ?? a.locations.map((l) => l.location));
      if (scope === 'NATIONAL' || scope === 'INTERNATIONAL') newLocs = [];
    }
    if (newLocs) await this.assertInScope(actor, newLocs.map((l) => l.path));

    await this.db.transaction(async (tx) => {
      const { translations, locationIds, tags, correctionNote, scheduledAt, videoUrl, scope: _askedScope, incidentAt, ...fields } = dto;
      const video = cleanVideo(videoUrl);
      await tx.update(articles).set({
        ...fields,
        ...(video !== undefined ? { youtubeId: video } : {}),
        ...(scope ? { scope } : {}),
        ...(scheduledAt !== undefined ? { scheduledAt: scheduledAt ? new Date(scheduledAt) : null } : {}),
        ...(incidentAt !== undefined ? { incidentAt: incidentAt ? new Date(incidentAt) : null } : {}),
        updatedAt: new Date(),
      }).where(eq(articles.id, id));
      if (translations) {
        await tx.delete(articleTranslations).where(eq(articleTranslations.articleId, id));
        await tx.insert(articleTranslations).values(translations.map((t) => ({ ...t, articleId: id })));
      }
      if (newLocs) {
        await tx.delete(articleLocations).where(eq(articleLocations.articleId, id));
        if (newLocs.length) await tx.insert(articleLocations).values([...new Set(newLocs.map((l) => l.id))].map((locationId) => ({ articleId: id, locationId })));
      }
      if (tags) {
        await tx.delete(articleTags).where(eq(articleTags.articleId, id));
        const clean = [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))];
        if (clean.length) await tx.insert(articleTags).values(clean.map((tag) => ({ articleId: id, tag })));
      }
      await this.audit.log({
        actorId: actor.id, action: a.status === 'PUBLISHED' ? 'article.correction' : 'article.update', entity: 'article', entityId: id, ip,
        metadata: { status: a.status, fields: Object.keys(dto), correctionNote, previousTranslations: translations && a.status === 'PUBLISHED' ? a.translations : undefined },
      }, tx as unknown as Db);
    });
    return this.require(id);
  }

  async transition(id: string, dto: TransitionDto, actor: AuthUser, ip: string) {
    const a = await this.require(id);
    const rule = WORKFLOW[dto.action];
    if (!rule.roles.includes(actor.role as Role)) throw new ForbiddenException(`Your role cannot "${dto.action}" stories`);
    if (!rule.from.includes(a.status)) throw new BadRequestException(`Cannot "${dto.action}" a story that is ${a.status}`);
    if (rule.authorOnly && a.authorId !== actor.id) throw new ForbiddenException('Only the reporter who wrote this story can submit it');
    if (rule.noteRequired && !dto.note?.trim()) throw new BadRequestException('Please add a note explaining this decision');
    if (rule.scoped) await this.assertInScope(actor, a.locations.map((l) => l.location.path));

    let to: ArticleStatus = rule.to;
    const patch: Partial<typeof articles.$inferInsert> = { updatedAt: new Date() };
    if (dto.action === 'publish') {
      if (!a.translations.length) throw new BadRequestException('Story has no text');
      if (a.scheduledAt && a.scheduledAt > new Date()) to = 'SCHEDULED';
      else patch.publishedAt = new Date();
      if (a.newsStatus === 'BREAKING') patch.isBreaking = true;
    }
    patch.status = to;

    // Optimistic lock: status must still be what we read, so two editors can't double-act.
    await this.db.transaction(async (tx) => {
      const res = await tx.update(articles).set(patch).where(and(eq(articles.id, id), eq(articles.status, a.status))).returning({ id: articles.id });
      if (!res.length) throw new BadRequestException('This story was just changed by someone else. Please refresh.');
      await tx.insert(articleStatusHistory).values({ articleId: id, fromStatus: a.status, toStatus: to, actorId: actor.id, note: dto.note });
      // citizen journalists: points when a story goes out, taken back if it is taken down
      const award = to === 'PUBLISHED' || to === 'SCHEDULED' ? await awardForPublish(tx as unknown as Db, id, a.authorId) : null;
      const revoked = dto.action === 'archive' ? await revokeForTakedown(tx as unknown as Db, id) : null;
      await this.audit.log({ actorId: actor.id, action: `article.${dto.action}`, entity: 'article', entityId: id, ip, metadata: { from: a.status, to, note: dto.note, award, revokedPoints: revoked?.points } }, tx as unknown as Db);
    });
    const breaking = to === 'PUBLISHED' && (a.isBreaking || a.newsStatus === 'BREAKING');
    const alert = breaking ? await this.breakingAlert(a, actor, ip) : undefined;
    return alert ? { ...(await this.require(id)), alert } : this.require(id);
  }

  /**
   * A breaking story has just gone live: notify every reader (a district sub-admin's alert goes to their story's area).
   * Never stops the publish — returns how many phones were reached, or why it was not sent.
   */
  private async breakingAlert(a: FullArticle, actor: AuthUser, ip: string): Promise<{ sent: number; phones: number } | { error: string }> {
    try {
      const t = a.translations.find((x) => x.language === 'te') ?? a.translations[0];
      const te = t.language === 'te';
      const loc = actor.role === 'DISTRICT_EDITOR' ? a.locations[0]?.location.id : undefined;
      const body = (t.summary || t.body || '').replace(/\s+/g, ' ').trim();
      const r = await this.push.broadcast(actor, {
        title: `🔴 ${te ? 'బ్రేకింగ్ న్యూస్' : 'Breaking news'}: ${a.imageOnly ? (te ? 'చిత్ర వార్త' : 'Photo news') : t.headline}`.slice(0, 150),
        body: (body.length > 140 ? body.slice(0, 140) + '…' : body) || 'MAVY NEWS',
        articleId: a.id, ...(loc ? { locationId: loc } : {}),
      }, ip);
      return { sent: r.sent, phones: r.phones };
    } catch (e) {
      this.log.warn(`breaking alert not sent: ${(e as Error).message}`);
      return { error: (e as Error).message };
    }
  }

  /**
   * Delete a story for good. Super Admin / Managing Editor: any story. Sub-admins (district editors): stories in their
   * area that are not live (they ask an admin to remove live ones). Reporters: only their own drafts.
   * A journalist's points for the story are taken back. A copy of the text is kept in the audit log.
   */
  async remove(id: string, actor: AuthUser, ip: string, reason?: string) {
    const a = await this.require(id);
    const role = actor.role as Role;
    const live = a.status === 'PUBLISHED' || a.status === 'SCHEDULED';
    if (UNSCOPED_ROLES.includes(role)) {
      // allowed
    } else if (role === 'DISTRICT_EDITOR') {
      if (live) throw new ForbiddenException('Live stories can be deleted only by the Super Admin. You can send it back or ask the admin.');
      await this.assertInScope(actor, a.locations.map((l) => l.location.path));
    } else if (a.authorId === actor.id && (a.status === 'DRAFT' || a.status === 'CHANGES_REQUESTED')) {
      // reporters may delete their own unfinished drafts
    } else {
      throw new ForbiddenException('You cannot delete this story.');
    }
    await this.db.transaction(async (tx) => {
      const revoked = await revokeForTakedown(tx as unknown as Db, id);
      await this.audit.log({
        actorId: actor.id, action: 'article.delete', entity: 'article', entityId: id, ip,
        metadata: { reason, status: a.status, slug: a.slug, authorId: a.authorId, translations: a.translations, revokedPoints: revoked?.points },
      }, tx as unknown as Db);
      await tx.delete(articles).where(eq(articles.id, id));
    });
    return { ok: true };
  }

  async newsroomList(q: NewsroomListQuery, actor: AuthUser) {
    const where: SQL[] = [];
    if (q.status) where.push(eq(articles.status, q.status as ArticleStatus));
    if (q.statuses) where.push(inArray(articles.status, q.statuses.split(',') as ArticleStatus[]));
    if (q.source === 'journalist') where.push(eq(articles.sourceType, 'CITIZEN'));
    if (q.source === 'staff') where.push(ne(articles.sourceType, 'CITIZEN'));
    const reportersOnlySeeOwn = actor.role === 'REPORTER' || actor.role === 'VIDEO_JOURNALIST';
    if (q.mine || reportersOnlySeeOwn) where.push(eq(articles.authorId, actor.id));
    else if (!UNSCOPED_ROLES.includes(actor.role as Role)) {
      const scope = await this.scopeIds(actor.id);
      if (!scope.length) return { items: [], total: 0 };
      const likeAny = or(...scope.map((s) => sql`${locations.path} like ${'%/' + s + '/%'}`));
      where.push(inArray(articles.id, this.db.select({ id: articleLocations.articleId }).from(articleLocations)
        .innerJoin(locations, eq(locations.id, articleLocations.locationId)).where(likeAny)));
    }
    const limit = q.limit ?? 30;
    const idRows = await this.db.select({ id: articles.id }).from(articles).where(and(...where))
      .orderBy(desc(articles.updatedAt)).limit(limit).offset(q.offset ?? 0);
    const [{ total }] = await this.db.select({ total: sql<number>`count(*)::int` }).from(articles).where(and(...where));
    const items = await this.hydrate(idRows.map((r) => r.id));
    return { items: idRows.map((r) => items.get(r.id)!), total };
  }

  /** A reporter's public page: name, photo, level and how many stories are live. Office accounts have no page. */
  async reporter(id: string) {
    const [u] = await this.db.select({ id: users.id, name: users.name, photoUrl: users.photoUrl, role: users.role, level: users.contributorLevel })
      .from(users).where(eq(users.id, id));
    if (!u || DESK_ROLES.includes(u.role as Role)) throw new NotFoundException('Reporter not found');
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(articles)
      .where(and(eq(articles.authorId, id), eq(articles.status, 'PUBLISHED'), ne(articles.sourceType, 'AI_ASSISTED')));
    if (!n) throw new NotFoundException('Reporter not found');
    return { id: u.id, name: u.name ?? 'MAVY NEWS', photoUrl: u.photoUrl, level: u.level, stories: n };
  }

  async newsroomGet(id: string) {
    const a = await this.require(id);
    const history = await this.db.select().from(articleStatusHistory).where(eq(articleStatusHistory.articleId, id)).orderBy(desc(articleStatusHistory.createdAt));
    return { ...a, history };
  }

  // ---------- Public reading ----------
  /** id → names of every place (small table, reloaded every 30 minutes) — builds "Mandal, District, State" lines. */
  private placeNames = new Map<string, { nameEn: string; nameTe: string; type?: string }>();
  private placeNamesAt = 0;
  private async loadPlaceNames() {
    if (this.placeNames.size && Date.now() - this.placeNamesAt < 30 * 60_000) return;
    const rows = await this.db.select({ id: locations.id, nameEn: locations.nameEn, nameTe: locations.nameTe, type: locations.type }).from(locations);
    this.placeNames = new Map(rows.map((r) => [r.id, { nameEn: r.nameEn, nameTe: r.nameTe, type: r.type }]));
    this.placeNamesAt = Date.now();
  }

  /** The story's most exact place with everything above it, smallest first: "Gooty, Anantapur, Andhra Pradesh". */
  placeLine(a: FullArticle, lang: Language): string {
    if (a.scope === 'NATIONAL' || a.scope === 'INTERNATIONAL') return SCOPE_PLACE[a.scope][lang === 'te' ? 'te' : 'en'];
    const locs = a.locations.map((l) => l.location).filter(Boolean);
    if (!locs.length) return '';
    const deepest = locs.reduce((x, y) => (y.path.length > x.path.length ? y : x));
    const ids = deepest.path.split('/').filter(Boolean).reverse();
    const names = ids.map((id) => this.placeNames.get(id) ?? (id === deepest.id ? deepest : undefined)).filter(Boolean) as { nameEn: string; nameTe: string }[];
    return names.map((n) => (lang === 'te' ? n.nameTe || n.nameEn : n.nameEn)).join(', ');
  }

  /** Poster place strip, both languages: "Village, Mandal, District" (no state; "జిల్లా"/"District" after the district). */
  posterPlace(a: FullArticle): { te: string; en: string } | null {
    if (a.scope === 'NATIONAL' || a.scope === 'INTERNATIONAL') return { te: SCOPE_PLACE[a.scope].te, en: SCOPE_PLACE[a.scope].en };
    const locs = a.locations.map((l) => l.location).filter(Boolean);
    if (!locs.length) return null;
    const deepest = locs.reduce((x, y) => (y.path.length > x.path.length ? y : x));
    const chain = deepest.path.split('/').filter(Boolean).reverse()
      .map((id) => this.placeNames.get(id) ?? (id === deepest.id ? deepest : undefined))
      .filter(Boolean) as { nameEn: string; nameTe: string; type?: string }[];
    const keep = chain.filter((n) => n.type !== 'STATE' && n.type !== 'PARLIAMENTARY_CONSTITUENCY' && n.type !== 'ASSEMBLY_CONSTITUENCY');
    const use = keep.length ? keep : chain; // a state-level story keeps the state name
    const word = (n: { type?: string }, te: boolean) => (n.type === 'DISTRICT' ? (te ? ' జిల్లా' : ' District') : n.type === 'MANDAL' ? (te ? ' మండలం' : ' Mandal') : '');
    return {
      te: use.map((n) => (n.nameTe || n.nameEn) + word(n, true)).join(', '),
      en: use.map((n) => n.nameEn + word(n, false)).join(', '),
    };
  }

  async hydrate(ids: string[]) {
    const map = new Map<string, FullArticle>();
    if (!ids.length) return map;
    await this.loadPlaceNames().catch(() => undefined);
    const rows = await this.db.query.articles.findMany({
      where: inArray(articles.id, ids),
      with: { translations: true, tags: true, locations: { with: { location: true } }, category: true, author: { columns: { id: true, name: true, contributorLevel: true, phone: true, photoUrl: true, role: true } } },
    });
    rows.forEach((r) => map.set(r.id, r as FullArticle));
    return map;
  }

  toCard(a: FullArticle, lang: Language, withBody = false) {
    const t = a.translations.find((x) => x.language === lang) ?? a.translations[0];
    return {
      id: a.id,
      slug: a.slug,
      language: t?.language,
      availableLanguages: a.translations.map((x) => x.language),
      headline: t?.headline,
      summary: t?.summary,
      /** the full story is longer than the summary: the app shows "Read full story" */
      hasMore: !!t?.body && t.body.trim().length > (t.summary ?? '').trim().length + 40,
      ...(withBody ? { body: t?.body, tags: a.tags.map((x) => x.tag) } : {}),
      category: { slug: a.category.slug, nameEn: a.category.nameEn, nameTe: a.category.nameTe },
      locations: a.locations.map((l) => ({ id: l.location.id, type: l.location.type, nameEn: l.location.nameEn, nameTe: l.location.nameTe })),
      // news written by the office (admin / editors / desk) is credited to "MAVY NEWS", not a person
      reporter: deskStory(a) ? 'MAVY NEWS' : a.author?.name ?? null,
      /** the reporter's small round photo (shared posters, story page) */
      reporterPhoto: deskStory(a) ? null : a.author?.photoUrl ?? null,
      /** opens the reporter's page (all their stories); none for office stories */
      reporterId: deskStory(a) ? null : a.authorId,
      /** LOCAL | STATE | NATIONAL | INTERNATIONAL */
      scope: a.scope,
      /** picture-only post: show just the image */
      imageOnly: a.imageOnly,
      /** "Mandal, District, State" of the story ("India" / "World" for national / international news) */
      placeLine: this.placeLine(a, t?.language ?? lang),
      /** share poster: place in Telugu and English, status label, incident time */
      posterPlace: this.posterPlace(a),
      newsStatus: (a as { newsStatus?: string | null }).newsStatus ?? null,
      incidentAt: (a as { incidentAt?: Date | null }).incidentAt ?? null,
      /** show the time on the poster only when the reporter gave it */
      incidentTimeKnown: !!(a as { incidentTimeKnown?: boolean }).incidentTimeKnown,
      /** set for citizen journalists: JUNIOR | JOURNALIST | SENIOR (senior shows a badge) */
      reporterLevel: a.sourceType === 'CITIZEN' ? a.author?.contributorLevel ?? null : null,
      sourceType: a.sourceType,
      sourceLabel: a.sourceName ?? SOURCE_LABELS[a.sourceType],
      isBreaking: a.isBreaking,
      isFeatured: a.isFeatured,
      likeCount: a.likeCount,
      dislikeCount: a.dislikeCount,
      commentCount: a.commentCount,
      shareCount: a.shareCount,
      viewCount: a.viewCount,
      heroImageUrl: a.heroImageUrl,
      heroImageCredit: a.heroImageCredit,
      /** YouTube video id when the story has a video */
      youtubeId: a.youtubeId ?? null,
      publishedAt: a.publishedAt,
      updatedAt: a.updatedAt,
      shareUrl: `${config.publicWebUrl}/n/${a.slug}`,
    };
  }

  async publicList(q: PublicListQuery) {
    const lang = q.lang ?? 'te';
    const where: SQL[] = [];
    if (q.breaking) where.push(eq(articles.isBreaking, true));
    if (q.authorId) where.push(eq(articles.authorId, q.authorId), sql`${articles.sourceType} <> 'AI_ASSISTED'`);
    if (q.category) {
      const [c] = await this.db.select({ id: categories.id }).from(categories).where(eq(categories.slug, q.category));
      if (!c) throw new NotFoundException('Category not found');
      where.push(eq(articles.categoryId, c.id));
    }
    if (q.locationId) {
      where.push(inArray(articles.id, this.db.select({ id: articleLocations.articleId }).from(articleLocations)
        .innerJoin(locations, eq(locations.id, articleLocations.locationId))
        .where(sql`${locations.path} like ${'%/' + q.locationId + '/%'}`)));
    }
    return this.page(where, q, lang);
  }

  /** Time-ordered, cursor-paginated list of published stories matching `where`. Adds liked/bookmarked flags for a logged-in reader. */
  async page(where: SQL[], q: { cursor?: string; limit?: number }, lang: Language, userId?: string) {
    const limit = q.limit ?? 20;
    where = [eq(articles.status, 'PUBLISHED'), ...where];
    const total = q.cursor ? undefined : (await this.db.select({ n: sql<number>`count(*)::int` }).from(articles).where(and(...where)))[0].n;
    if (q.cursor) {
      const [ts, cid] = Buffer.from(q.cursor, 'base64url').toString().split('|');
      const d = new Date(ts);
      if (!cid || isNaN(d.getTime()) || !/^[0-9a-f-]{36}$/.test(cid)) throw new BadRequestException('Invalid cursor');
      where.push(or(lt(articles.publishedAt, d), and(eq(articles.publishedAt, d), lt(articles.id, cid)))!);
    }
    const idRows = await this.db.select({ id: articles.id, publishedAt: articles.publishedAt }).from(articles)
      .where(and(...where)).orderBy(desc(articles.publishedAt), desc(articles.id)).limit(limit);
    const map = await this.hydrate(idRows.map((r) => r.id));
    const flags = await this.flags(idRows.map((r) => r.id), userId);
    const last = idRows[idRows.length - 1];
    return {
      total,
      items: idRows.map((r) => ({ ...this.toCard(map.get(r.id)!, lang), ...flags(r.id) })),
      nextCursor: idRows.length === limit && last ? Buffer.from(`${last.publishedAt!.toISOString()}|${last.id}`).toString('base64url') : null,
    };
  }

  /** Returns a lookup of { liked, bookmarked } for the reader. */
  async flags(ids: string[], userId?: string) {
    if (!ids.length) return (_: string) => ({});
    // the 3 most used reactions on each story (shown like Facebook: 👍❤️😂 12)
    const tops = await this.db.select({ id: likes.articleId, kind: likes.kind, n: sql<number>`count(*)::int` }).from(likes)
      .where(inArray(likes.articleId, ids)).groupBy(likes.articleId, likes.kind);
    const topOf = (id: string) => tops.filter((x) => x.id === id).sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.kind);
    if (!userId || userId.startsWith('guest:')) return (id: string) => ({ topReactions: topOf(id) });
    const [b, l, d] = await Promise.all([
      this.db.select({ id: bookmarks.articleId }).from(bookmarks).where(and(eq(bookmarks.userId, userId), inArray(bookmarks.articleId, ids))),
      this.db.select({ id: likes.articleId, kind: likes.kind }).from(likes).where(and(eq(likes.userId, userId), inArray(likes.articleId, ids))),
      this.db.select({ id: dislikes.articleId }).from(dislikes).where(and(eq(dislikes.userId, userId), inArray(dislikes.articleId, ids))),
    ]);
    const bs = new Set(b.map((x) => x.id)), lm = new Map(l.map((x) => [x.id, x.kind])), ds = new Set(d.map((x) => x.id));
    return (id: string) => ({ bookmarked: bs.has(id), liked: lm.has(id), myReaction: lm.get(id) ?? null, disliked: ds.has(id), topReactions: topOf(id) });
  }

  async publicGet(slug: string, lang: Language = 'te', userId?: string) {
    const [row] = await this.db.update(articles).set({ viewCount: sql`${articles.viewCount} + 1` })
      .where(and(eq(articles.slug, slug), eq(articles.status, 'PUBLISHED'))).returning({ id: articles.id, categoryId: articles.categoryId });
    if (!row) throw new NotFoundException('Story not found');
    const a = (await this.loadFull(row.id)) as FullArticle;
    const relatedIds = await this.db.select({ id: articles.id }).from(articles)
      .where(and(eq(articles.status, 'PUBLISHED'), eq(articles.categoryId, row.categoryId), ne(articles.id, row.id)))
      .orderBy(desc(articles.publishedAt)).limit(5);
    const rel = await this.hydrate(relatedIds.map((r) => r.id));
    const f = await this.flags([a.id], userId);
    return { ...this.toCard(a, lang, true), ...f(a.id), related: relatedIds.map((r) => this.toCard(rel.get(r.id)!, lang)) };
  }
}
