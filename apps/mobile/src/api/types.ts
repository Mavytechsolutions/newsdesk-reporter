export type Lang = 'te' | 'en';

export interface Place {
  id: string;
  type: string;
  nameEn: string;
  nameTe: string;
}

export interface Category {
  id: string;
  slug: string;
  nameEn: string;
  nameTe: string;
  isVirtual: boolean;
}

export interface ArticleCard {
  id: string;
  slug: string;
  language: Lang;
  availableLanguages: Lang[];
  headline: string;
  summary: string;
  body?: string;
  /** the full story is longer than the summary */
  hasMore?: boolean;
  tags?: string[];
  category: { slug: string; nameEn: string; nameTe: string };
  locations: Place[];
  reporter: string | null;
  /** reporter's small round photo */
  reporterPhoto?: string | null;
  /** "Mandal, District, State" */
  placeLine?: string;
  scope?: Scope;
  /** picture-only post: show just the image */
  imageOnly?: boolean;
  /** citizen journalists only */
  reporterLevel?: JournalistLevel | null;
  sourceType: 'STAFF' | 'CITIZEN' | 'AGENCY' | 'AI_ASSISTED';
  sourceLabel: string;
  isBreaking: boolean;
  isFeatured: boolean;
  likeCount: number;
  dislikeCount: number;
  /** this reader's reaction (like, love, haha, wow, sad, angry) */
  myReaction?: string | null;
  /** the story's most used reactions */
  topReactions?: string[];
  commentCount: number;
  shareCount: number;
  heroImageUrl: string | null;
  heroImageCredit: string | null;
  /** opens the reporter's page (none for office stories) */
  reporterId?: string | null;
  /** share poster: BREAKING | EXCLUSIVE | DEVELOPING | OFFICIAL */
  newsStatus?: string | null;
  /** when the incident happened */
  incidentAt?: string | null;
  /** false: no time given — show only the date */
  incidentTimeKnown?: boolean;
  /** poster place strip in both languages: "Village, Mandal, District" */
  posterPlace?: { te: string; en: string } | null;
  /** YouTube video id when the story has a video */
  youtubeId?: string | null;
  publishedAt: string;
  updatedAt: string;
  shareUrl: string;
  liked?: boolean;
  disliked?: boolean;
  bookmarked?: boolean;
  related?: ArticleCard[];
}

export interface Page {
  items: ArticleCard[];
  nextCursor: string | null;
  total?: number;
  needsLocation?: boolean;
  didYouMean?: string | null;
  /** For You: everything from the last 24 hours has been shown */
  caughtUp?: boolean;
}

export interface Me {
  id: string;
  phone: string | null;
  email?: string | null;
  role?: string;
  /** what this login may do right now: READER for phone logins; the staff role for email + password logins */
  sessionRole?: string;
  name: string | null;
  language: Lang;
  locations: (Place & { isPrimary: boolean })[];
  categories: Category[];
  /** breaking-news alerts on this person's phone */
  notifyBreaking?: boolean;
}

export interface Comment {
  id: string;
  body: string;
  author: string;
  createdAt: string;
  mine: boolean;
}

export type JournalistLevel = 'JUNIOR' | 'JOURNALIST' | 'SENIOR';
export interface JournalistMe {
  state: 'NONE' | 'PENDING' | 'REJECTED' | 'APPROVED' | 'SUSPENDED';
  application: { id: string; status: string; note: string | null; name: string; createdAt: string; reviewedAt: string | null } | null;
  name: string | null;
  level: JournalistLevel | null;
  points: number;
  approvedPosts: number;
  since: string | null;
  next: { level: JournalistLevel; at: number; remaining: number } | null;
  pointsPerPost: number | null;
  levels: { level: JournalistLevel; from: number; points: number; te: string; en: string }[];
}
/** where the news is about */
export type Scope = 'LOCAL' | 'STATE' | 'NATIONAL' | 'INTERNATIONAL';

export interface MyPost {
  scope?: Scope;
  imageOnly?: boolean;
  id: string;
  slug: string;
  status: 'SUBMITTED' | 'IN_REVIEW' | 'CHANGES_REQUESTED' | 'APPROVED' | 'SCHEDULED' | 'PUBLISHED' | 'REJECTED' | 'ARCHIVED' | 'DRAFT';
  language: Lang;
  headline: string;
  body: string;
  category: { id: string; slug: string; nameEn: string; nameTe: string };
  location: { id: string; nameEn: string; nameTe: string } | null;
  heroImageUrl: string | null;
  youtubeId?: string | null;
  editorNote: string | null;
  points: number;
  createdAt: string;
  publishedAt: string | null;
  shareUrl: string | null;
}
