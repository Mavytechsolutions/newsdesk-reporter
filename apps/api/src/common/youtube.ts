/** YouTube links on stories: accept any normal YouTube address, keep only the 11-character video id. */
import { BadRequestException } from '@nestjs/common';

const ID = /^[A-Za-z0-9_-]{11}$/;

export function youtubeId(input?: string | null): string | null {
  if (!input) return null;
  const s = input.trim();
  if (!s) return null;
  if (ID.test(s)) return s;
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { const m = u.pathname.match(/^\/(shorts|embed|live|v)\/([^/?#]+)/); if (m) id = m[2]; }
  }
  return id && ID.test(id) ? id : null;
}

/** For saving: undefined = not changed, '' or null = remove, anything else must be a YouTube video. */
export function cleanVideo(input: string | null | undefined): string | null | undefined {
  if (input === undefined) return undefined;
  if (input === null || input.trim() === '') return null;
  const id = youtubeId(input);
  if (!id) throw new BadRequestException('This is not a YouTube video link. Copy the link from the YouTube app: Share → Copy link.');
  return id;
}
