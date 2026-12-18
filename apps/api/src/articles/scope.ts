/**
 * Where a story is about. Decides which readers and sections get it:
 *  LOCAL          — a mandal/district: readers of that place (Local tab, For You of that area)
 *  STATE          — all of Andhra Pradesh or Telangana: every reader + that state's section
 *  NATIONAL       — India: every reader + National section
 *  INTERNATIONAL  — world: every reader + International section
 */
export const SCOPES = ['LOCAL', 'STATE', 'NATIONAL', 'INTERNATIONAL'] as const;
export type Scope = (typeof SCOPES)[number];

/** The National / International sections are categories too: choosing them sets the scope. */
export function scopeFor(categorySlug: string | undefined, asked: Scope | undefined, locationTypes: string[]): Scope {
  if (categorySlug === 'national') return 'NATIONAL';
  if (categorySlug === 'international') return 'INTERNATIONAL';
  if (asked) return asked;
  if (locationTypes.length && locationTypes.every((t) => t === 'STATE')) return 'STATE';
  return 'LOCAL';
}

export const SCOPE_PLACE: Record<'NATIONAL' | 'INTERNATIONAL', { en: string; te: string }> = {
  NATIONAL: { en: 'India', te: 'భారతదేశం' },
  INTERNATIONAL: { en: 'World', te: 'ప్రపంచం' },
};
