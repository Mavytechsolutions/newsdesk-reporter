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

const LOGO = [path.resolve(__dirname, '..', '..', 'assets', 'brand', 'logo.png'), path.resolve(process.cwd(), 'assets', 'brand', 'logo.png')].find((f) => existsSync(f));

/** The MAVY NEWS logo on a small white plate (the logo has a white background), height h. */
async function logoPlate(h: number): Promise<{ img: Buffer; w: number; h: number } | null> {
  if (!LOGO) return null;
  const inner = h - 8;
  const logo = await sharp(LOGO).resize({ height: inner }).png().toBuffer({ resolveWithObject: true });
  const w = logo.info.width + 12;
  const img = await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: rect(w, h, '#FFFFFF', 7), top: 0, left: 0 }, { input: logo.data, top: 4, left: 6 }]).png().toBuffer();
  return { img, w, h };
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One block of wrapped text as a transparent picture. */
async function text(s: string, opts: { size: number; bold?: boolean; color: string; width: number; spacing?: number; markup?: boolean; center?: boolean }) {
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${opts.color}" size="${Math.round(opts.size * 1024 * 0.75)}">${opts.markup ? s : xml(s)}</span>`,
      fontfile: opts.bold ? BOLD : REG, font: `Noto Sans Telugu ${opts.bold ? 'Bold' : ''}`.trim(),
      width: opts.width, wrap: 'word-char', rgba: true, align: opts.center ? 'centre' : 'left', spacing: opts.spacing ?? Math.round(opts.size * 0.45), dpi: 72,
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

/**
 * Tall poster like Way2News link previews: photo on top, a brand strip ("download MAVY NEWS"), the reporter line,
 * then the headline and story in large text. Fixed 600 × 830 so WhatsApp shows it as a big, readable card.
 */
export async function renderPoster(a: PosterStory): Promise<Buffer> {
  const te = a.language === 'te';
  const PW = 600, PH = 830, P = 18;
  const inner = PW - P * 2;
  const layers: OverlayOptions[] = [];
  let y = 0;

  // photo
  const photoBuf = await load(a.heroImageUrl ?? (a.youtubeId ? `https://i.ytimg.com/vi/${a.youtubeId}/hqdefault.jpg` : null));
  if (photoBuf) {
    const ph = 300;
    const p = await sharp(photoBuf).rotate().resize(PW, ph, { fit: 'cover', position: 'attention' }).jpeg().toBuffer().catch(() => null);
    if (p) { layers.push({ input: p, top: 0, left: 0 }); y = ph; }
  }

  // brand strip: "Telugu local news · download" + MAVY NEWS
  const stripH = 58;
  layers.push({ input: rect(PW, stripH, NAVY), top: y, left: 0 });
  const tag = await text(te ? 'మీ ఊరి వార్తలు. యాప్ డౌన్‌లోడ్ చేయండి' : 'Your local news. Download the app', { size: 22, color: '#FFFFFF', width: 360 });
  layers.push({ input: tag.img, top: y + Math.round((stripH - tag.h) / 2), left: P });
  const logo = (await logoPlate(stripH - 12)) ?? (await text('MAVY <span foreground="#22C55E">NEWS</span>', { size: 32, bold: true, color: '#FFFFFF', width: 240, markup: true }));
  layers.push({ input: logo.img, top: y + Math.round((stripH - logo.h) / 2), left: PW - P - logo.w });
  y += stripH;

  // reporter line (with small round photo) — the person who sent the news
  const face = await load(a.reporterPhoto);
  const fs = 34;
  const who = `${te ? 'వార్త అందించినవారు' : 'Reported by'}: ${a.reporter || 'MAVY NEWS'}${a.placeLine ? ` · ${a.placeLine}` : ''}`;
  const by = await text(who, { size: 21, bold: true, color: NAVY, width: inner - (face ? fs + 10 : 0) });
  const byH = Math.max(face ? fs : 0, by.h) + 16;
  layers.push({ input: rect(PW, byH, '#EEF3FA'), top: y, left: 0 });
  let tx = P;
  if (face) {
    const circle = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${fs}" height="${fs}"><circle cx="${fs / 2}" cy="${fs / 2}" r="${fs / 2}"/></svg>`);
    const f = await sharp(face).resize(fs, fs, { fit: 'cover' }).composite([{ input: circle, blend: 'dest-in' }]).png().toBuffer().catch(() => null);
    if (f) { layers.push({ input: f, top: y + Math.round((byH - fs) / 2), left: P }); tx = P + fs + 10; }
  }
  layers.push({ input: by.img, top: y + Math.round((byH - by.h) / 2), left: tx });
  y += byH + 14;

  // headline + story, as large as the space allows
  const head = await fitted(a.headline, 170, { size: 37, bold: true, color: '#111827', width: inner, spacing: 4 });
  layers.push({ input: head.img, top: y, left: P });
  y += head.h + 10;
  const story = (a.summary || a.body || '').replace(/\s+/g, ' ').trim();
  const room = PH - y - 16;
  if (story && room > 40) {
    const st = await fitted(story, room, { size: 29, color: '#374151', width: inner, spacing: 9 });
    layers.push({ input: st.img, top: y, left: P });
  }

  return sharp({ create: { width: PW, height: PH, channels: 3, background: '#FFFFFF' } })
    .composite(layers).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
}

/**
 * Preview picture for a VIDEO story, like a Facebook reel shared on WhatsApp: the headline in yellow on a black band,
 * the video's picture with a big play button, and a small MAVY NEWS mark.
 */
export async function renderVideoPoster(a: PosterStory): Promise<Buffer> {
  const VW = 640, P = 20;
  const layers: OverlayOptions[] = [];
  const head = await fitted(a.headline, 150, { size: 36, bold: true, color: '#FFE600', width: VW - P * 2, spacing: 6, center: true });
  const bandH = head.h + 34;
  layers.push({ input: head.img, top: 17, left: Math.round((VW - head.w) / 2) });
  let thumb: Buffer | null = null;
  if (a.youtubeId) {
    for (const q of ['maxresdefault', 'sddefault', 'hqdefault']) {
      thumb = await load(`https://i.ytimg.com/vi/${a.youtubeId}/${q}.jpg`);
      if (thumb && thumb.length > 2000) break; // YouTube sends a tiny grey picture when a size is missing
    }
  }
  if (!thumb) thumb = await load(a.heroImageUrl);
  const vh = 560;
  const pic = thumb
    ? await sharp(thumb).resize(VW, vh, { fit: 'cover', position: 'attention' }).jpeg().toBuffer().catch(() => null)
    : null;
  layers.push({ input: pic ?? rect(VW, vh, '#1F2937'), top: bandH, left: 0 });
  // play button
  const pb = 150;
  const play = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${pb}" height="${pb}"><circle cx="${pb / 2}" cy="${pb / 2}" r="${pb / 2 - 2}" fill="rgba(0,0,0,0.55)"/><circle cx="${pb / 2}" cy="${pb / 2}" r="${pb / 2 - 26}" fill="rgba(0,0,0,0.35)"/><path d="M${pb * 0.4} ${pb * 0.3} L${pb * 0.4} ${pb * 0.7} L${pb * 0.72} ${pb * 0.5} Z" fill="#fff"/></svg>`);
  layers.push({ input: play, top: bandH + Math.round((vh - pb) / 2), left: Math.round((VW - pb) / 2) });
  // MAVY NEWS mark
  const plate = await logoPlate(52);
  if (plate) layers.push({ input: plate.img, top: bandH + vh - plate.h - 16, left: VW - plate.w - 16 });
  return sharp({ create: { width: VW, height: bandH + vh, channels: 3, background: '#000000' } })
    .composite(layers).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
}

/** Quick self-check (used by /api/v1/health/poster): draws a Telugu line and reports its size. */
export async function posterSelfCheck() {
  const t0 = Date.now();
  const r = await text('తిరుమల టీటీడీకి విరాళం', { size: 40, bold: true, color: '#000000', width: 800 });
  return { fontDir: FONT_DIR, teluguWidth: r.w, teluguHeight: r.h, ms: Date.now() - t0 };
}
