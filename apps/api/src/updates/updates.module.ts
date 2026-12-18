/**
 * Live (over-the-air) updates for the MAVY NEWS app — our own server, no Expo account.
 * Speaks the Expo Updates protocol v1: the app asks GET /updates/manifest and gets the newest
 * version of its screens (JavaScript + pictures) made by deploy/publish-update.sh.
 *
 * Files: <UPDATES_DIR>/<runtimeVersion>/<updateId>/{metadata.json, expoConfig.json, ...exported files}
 * The newest folder (highest name, a timestamp) is the live one. Delete a folder to take it back.
 */
import { Controller, Get, Headers, Injectable, Module, NotFoundException, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { Public } from '../common/auth.decorators';

const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', json: 'application/json',
  mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', js: 'application/javascript', hbc: 'application/javascript', bundle: 'application/javascript',
};
const SAFE = /^[A-Za-z0-9._-]+$/;

interface Built { id: string; createdAt: string; body: string }

@Injectable()
export class UpdatesService {
  private cache = new Map<string, Built>();
  root() { return process.env.UPDATES_DIR ?? path.join(process.env.APK_DIR ?? '/data/apk', 'updates'); }

  /** Newest published folder for this runtime, or null. */
  latest(runtime: string): string | null {
    if (!SAFE.test(runtime)) return null;
    const dir = path.join(this.root(), runtime);
    if (!existsSync(dir)) return null;
    const ok = readdirSync(dir).filter((n) => SAFE.test(n) && existsSync(path.join(dir, n, 'metadata.json'))).sort();
    return ok.length ? path.join(dir, ok[ok.length - 1]) : null;
  }

  private hash(file: string) {
    const buf = readFileSync(file);
    return { sha: createHash('sha256').update(buf).digest('base64url'), md5: createHash('md5').update(buf).digest('hex') };
  }

  /** The manifest JSON for one update folder (cached; folders never change once published). */
  manifest(dir: string, runtime: string, platform: string, base: string): Built {
    const key = `${dir}|${platform}|${base}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const name = path.basename(dir);
    const meta = JSON.parse(readFileSync(path.join(dir, 'metadata.json'), 'utf8'));
    const files = meta.fileMetadata?.[platform];
    if (!files?.bundle) throw new NotFoundException();
    const url = (f: string) => `${base}/api/v1/updates/assets?r=${encodeURIComponent(runtime)}&u=${encodeURIComponent(name)}&f=${encodeURIComponent(f)}`;
    const asset = (f: string, ext: string, contentType: string) => {
      const h = this.hash(path.join(dir, f));
      return { hash: h.sha, key: h.md5, fileExtension: `.${ext}`, contentType, url: url(f) };
    };
    const cfgFile = path.join(dir, 'expoConfig.json');
    const expoClient = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, 'utf8')) : undefined;
    // a stable UUID made from the folder's content, so the app knows when it already has it
    const id = createHash('sha256').update(`${name}|${readFileSync(path.join(dir, 'metadata.json'))}`).digest('hex');
    const uuid = `${id.slice(0, 8)}-${id.slice(8, 12)}-4${id.slice(13, 16)}-a${id.slice(17, 20)}-${id.slice(20, 32)}`;
    const createdAt = statSync(path.join(dir, 'metadata.json')).mtime.toISOString();
    const m = {
      id: uuid,
      createdAt,
      runtimeVersion: runtime,
      launchAsset: asset(files.bundle, 'bundle', 'application/javascript'),
      assets: (files.assets ?? []).map((a: { path: string; ext: string }) => asset(a.path, a.ext, TYPES[a.ext] ?? 'application/octet-stream')),
      metadata: {},
      extra: expoClient ? { expoClient } : {},
    };
    const built = { id: uuid, createdAt, body: JSON.stringify(m) };
    this.cache.set(key, built);
    return built;
  }

  file(runtime: string, update: string, rel: string): string {
    if (!SAFE.test(runtime) || !SAFE.test(update) || !rel || rel.includes('..') || path.isAbsolute(rel)) throw new NotFoundException();
    const dir = path.join(this.root(), runtime, update);
    const p = path.resolve(dir, rel);
    if (!p.startsWith(dir + path.sep) || !existsSync(p) || !statSync(p).isFile()) throw new NotFoundException();
    return p;
  }
}

function multipart(res: Response, name: 'manifest' | 'directive', json: string) {
  const b = `mavy-${randomUUID()}`;
  res.status(200);
  res.setHeader('expo-protocol-version', '1');
  res.setHeader('expo-sfv-version', '0');
  res.setHeader('cache-control', 'private, max-age=0');
  res.setHeader('content-type', `multipart/mixed; boundary=${b}`);
  res.end(Buffer.from(`--${b}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${json}\r\n--${b}--\r\n`, 'utf8'));
}

@Controller('updates')
export class UpdatesController {
  constructor(private s: UpdatesService) {}

  @Public() @Get('manifest')
  manifest(
    @Headers('expo-platform') platformH: string | undefined,
    @Headers('expo-runtime-version') runtimeH: string | undefined,
    @Headers('expo-current-update-id') current: string | undefined,
    @Query('platform') platformQ: string | undefined,
    @Query('runtime-version') runtimeQ: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const platform = platformH ?? platformQ ?? '';
    const runtime = runtimeH ?? runtimeQ ?? '';
    if (!['android', 'ios'].includes(platform) || !runtime) { res.status(400).json({ message: 'expo-platform and expo-runtime-version are required' }); return; }
    const noUpdate = () => multipart(res, 'directive', JSON.stringify({ type: 'noUpdateAvailable' }));
    const dir = this.s.latest(runtime);
    if (!dir) return noUpdate();
    const base = process.env.PUBLIC_WEB_URL ?? `${req.protocol}://${req.get('host')}`;
    let m: Built;
    try { m = this.s.manifest(dir, runtime, platform, base.replace(/\/$/, '')); } catch { return noUpdate(); }
    if (current && current.toLowerCase() === m.id) return noUpdate();
    multipart(res, 'manifest', m.body);
  }

  @Public() @Get('assets')
  asset(@Query('r') r: string, @Query('u') u: string, @Query('f') f: string, @Res() res: Response) {
    const p = this.s.file(r, u, f);
    const ext = path.extname(p).slice(1);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.type(TYPES[ext] ?? 'application/octet-stream').sendFile(p);
  }

  /** What is live now (for checking from a browser). */
  @Public() @Get('status')
  status(@Query('runtime') runtime = '1') {
    const dir = this.s.latest(runtime);
    return { runtime, live: dir ? path.basename(dir) : null };
  }
}

@Module({ providers: [UpdatesService], controllers: [UpdatesController] })
export class UpdatesModule {}
