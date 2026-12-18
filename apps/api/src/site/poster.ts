/**
 * The news poster drawn on the server (photo + headline + story + "Reported by" + place), like the one the app
 * makes for sharing. It is the story link's preview picture (og:image), so a link shared on WhatsApp shows this
 * poster as a big tappable card that opens the story in the MAVY NEWS app — the way Way2News links look.
 */
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import sharp, { type OverlayOptions } from 'sharp';
import { config } from '../config';

const FONT_DIR = [path.resolve(__dirname, '..', '..', 'assets', 'fonts'), path.resolve(process.cwd(), 'assets', 'fonts')].find((d) => existsSync(d))!;
// the server's small Linux has no font settings: point the text drawer at our own fonts (read when it first draws text)
if (!process.env.FONTCONFIG_FILE) process.env.FONTCONFIG_FILE = path.join(FONT_DIR, 'fonts.conf');
const BOLD = path.join(FONT_DIR, 'NotoSansTelugu_700Bold.ttf');
const REG = path.join(FONT_DIR, 'NotoSansTelugu_400Regular.ttf');
const W = 900; // picture width (WhatsApp shows big previews for pictures up to ~300 KB)
const PAD = 36;
const NAVY = '#0B1F3A';

export interface PosterStory {
  headline: string; summary: string; body?: string; language: string;
  heroImageUrl?: string | null; youtubeId?: string | null;
  reporter?: string | null; reporterPhoto?: string | null; placeLine?: string;
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One block of wrapped text as a transparent picture. */
async function text(s: string, opts: { size: number; bold?: boolean; color: string; width: number; spacing?: number; markup?: boolean }) {
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${opts.color}" size="${Math.round(opts.size * 1024 * 0.75)}">${opts.markup ? s : xml(s)}</span>`,
      fontfile: opts.bold ? BOLD : REG, font: `Noto Sans Telugu ${opts.bold ? 'Bold' : ''}`.trim(),
      width: opts.width, wrap: 'word-char', rgba: true, spacing: opts.spacing ?? Math.round(opts.size * 0.45), dpi: 72,
    },
  }).png().toBuffer({ resolveWithObject: true });
  return { img: data, w: info.width, h: info.height };
}

/** Text cut down (word by word) until it fits in maxH pixels, ending with "…" when shortened. */
async function fitted(s: string, maxH: number, o: Parameters<typeof text>[1]) {
  let words = s.trim().split(/\s+/);
  let r = await text(s.trim(), o);
  while (r.h > maxH && words.length > 4) {
    words = words.slice(0, Math.max(4, Math.floor(words.length * 0.85)));
    r = await text(words.join(' ') + ' …', o);
  }
  return r;
}

/** A photo kept on our own server (/media/...) is read from disk; YouTube thumbnails are downloaded. */
async function load(url: string | null | undefined): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const m = /\/media\/([A-Za-z0-9._-]+)$/.exec(url);
    if (m) { const p = path.join(config.mediaDir, m[1]); return existsSync(p) ? readFileSync(p) : null; }
    if (/^https:\/\/i\.ytimg\.com\//.test(url)) {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
      return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
    }
  } catch { /* draw the poster without the photo */ }
  return null;
}

const rect = (w: number, h: number, color: string, r = 0) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" fill="${color}"/></svg>`);

export async function renderPoster(a: PosterStory): Promise<Buffer> {
  const te = a.language === 'te';
  const inner = W - PAD * 2;
  const layers: OverlayOptions[] = [];
  let y = 0;

  // header: MAVY NEWS
  const headH = 96;
  layers.push({ input: rect(W, headH, NAVY), top: 0, left: 0 });
  const logo = await text('MAVY <span foreground="#22C55E">NEWS</span>', { size: 40, bold: true, color: '#FFFFFF', width: 400, markup: true });
  layers.push({ input: logo.img, top: Math.round((headH - logo.h) / 2), left: PAD });
  const tag = await text(te ? 'మీ ఊరి వార్తలు · హైపర్ లోకల్' : 'Your local news · hyperlocal', { size: 22, color: '#E5E7EB', width: 420 });
  layers.push({ input: tag.img, top: Math.round((headH - tag.h) / 2), left: W - PAD - tag.w });
  y = headH;

  // photo (16:9)
  const photoBuf = await load(a.heroImageUrl ?? (a.youtubeId ? `https://i.ytimg.com/vi/${a.youtubeId}/hqdefault.jpg` : null));
  if (photoBuf) {
    const ph = Math.round(W * 9 / 16);
    const p = await sharp(photoBuf).rotate().resize(W, ph, { fit: 'cover', position: 'attention' }).jpeg().toBuffer().catch(() => null);
    if (p) { layers.push({ input: p, top: y, left: 0 }); y += ph; }
  }

  // headline + story
  y += 28;
  const head = await fitted(a.headline, 200, { size: 40, bold: true, color: '#0B1F3A', width: inner, spacing: 4 });
  layers.push({ input: head.img, top: y, left: PAD });
  y += head.h + 18;
  const story = (a.summary || a.body || '').replace(/\s+/g, ' ').trim();
  if (story) {
    const s = await fitted(story, photoBuf ? 330 : 560, { size: 28, color: '#1F2937', width: inner, spacing: 8 });
    layers.push({ input: s.img, top: y, left: PAD });
    y += s.h;
  }
  y += 30;

  // byline: reporter (with small round photo) + place
  const face = await load(a.reporterPhoto);
  const faceSize = 64;
  const by = await text(`${te ? 'వార్త అందించినవారు' : 'Reported by'}: ${a.reporter || 'MAVY NEWS'}`, { size: 26, bold: true, color: NAVY, width: inner - (face ? faceSize + 16 : 0) });
  const place = a.placeLine ? await text(`📍 ${a.placeLine}`.replace('📍 ', '• '), { size: 22, color: '#4B5563', width: inner - (face ? faceSize + 16 : 0) }) : null;
  const byH = Math.max(face ? faceSize : 0, by.h + (place ? place.h + 4 : 0)) + 32;
  layers.push({ input: rect(W, byH, '#EEF3FA'), top: y, left: 0 });
  let tx = PAD;
  if (face) {
    const circle = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${faceSize}" height="${faceSize}"><circle cx="${faceSize / 2}" cy="${faceSize / 2}" r="${faceSize / 2}"/></svg>`);
    const f = await sharp(face).resize(faceSize, faceSize, { fit: 'cover' }).composite([{ input: circle, blend: 'dest-in' }]).png().toBuffer().catch(() => null);
    if (f) { layers.push({ input: f, top: y + Math.round((byH - faceSize) / 2), left: PAD }); tx = PAD + faceSize + 16; }
  }
  const textH = by.h + (place ? place.h + 4 : 0);
  let ty = y + Math.round((byH - textH) / 2);
  layers.push({ input: by.img, top: ty, left: tx });
  if (place) layers.push({ input: place.img, top: ty + by.h + 4, left: tx });
  y += byH;

  // footer
  const footH = 84;
  layers.push({ input: rect(W, footH, NAVY), top: y, left: 0 });
  const ft = await text(te ? 'పూర్తి వార్త MAVY NEWS యాప్‌లో' : 'Full story on the MAVY NEWS app', { size: 24, color: '#FFFFFF', width: 560 });
  layers.push({ input: ft.img, top: y + Math.round((footH - ft.h) / 2), left: PAD });
  const badge = await text('MAVY NEWS', { size: 24, bold: true, color: NAVY, width: 260 });
  const bw = badge.w + 32, bh = badge.h + 16;
  layers.push({ input: rect(bw, bh, '#22C55E', 10), top: y + Math.round((footH - bh) / 2), left: W - PAD - bw });
  layers.push({ input: badge.img, top: y + Math.round((footH - badge.h) / 2), left: W - PAD - bw + 16 });
  y += footH;

  return sharp({ create: { width: W, height: y, channels: 3, background: '#FFFFFF' } })
    .composite(layers).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
}

/** Quick self-check (used by /api/v1/health/poster): draws a Telugu line and reports its size. */
export async function posterSelfCheck() {
  const t0 = Date.now();
  const r = await text('తిరుమల టీటీడీకి విరాళం', { size: 40, bold: true, color: '#000000', width: 800 });
  return { fontDir: FONT_DIR, teluguWidth: r.w, teluguHeight: r.h, ms: Date.now() - t0 };
}
