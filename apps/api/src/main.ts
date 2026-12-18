import { posterSelfCheck } from './site/poster';
import 'reflect-metadata';
import { INestApplication, RequestMethod, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { config } from './config';

export function configureApp(app: INestApplication) {
  // No HTTPS on the server yet: don't tell browsers to upgrade requests (it would break the newsroom page).
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } }, hsts: false }));
  app.enableCors({ origin: config.corsOrigins.length ? config.corsOrigins : false, credentials: true });
  // Upload diagnostics: one line per photo upload (size, result, phone type) — no names, no photos, no tokens.
  app.use((req: any, res: any, next: any) => {
    if (req.method === 'POST' && /\/(journalist\/(apply|media)|media|admin\/quick-news)/.test(req.url || '')) {
      const t = Date.now();
      const size = req.headers['content-length'] ?? 'chunked';
      const ua = String(req.headers['user-agent'] || '').slice(0, 80);
      let aborted = false;
      req.on('aborted', () => { aborted = true; console.log(`UPLOAD aborted ${req.url} size=${size} after=${Date.now() - t}ms ua="${ua}"`); });
      res.on('finish', () => { if (!aborted) console.log(`UPLOAD ${res.statusCode} ${req.url} size=${size} ${Date.now() - t}ms ua="${ua}"`); });
    }
    next();
  });
  app.setGlobalPrefix('api/v1', {
    exclude: [
      // public website (www.mavynews.com)
      { path: '/', method: RequestMethod.GET },
      { path: 'n/:slug', method: RequestMethod.GET },
      { path: 'n/:slug/poster.jpg', method: RequestMethod.GET },
      { path: 'c/:slug', method: RequestMethod.GET },
      { path: 'd/:slug', method: RequestMethod.GET },
      { path: 'find', method: RequestMethod.GET },
      { path: 'about', method: RequestMethod.GET },
      { path: 'contact', method: RequestMethod.GET },
      { path: 'grievance', method: RequestMethod.GET },
      { path: 'privacy', method: RequestMethod.GET },
      { path: 'delete-account', method: RequestMethod.GET },
      { path: 'release/:file', method: RequestMethod.GET },
      { path: 'site/:file', method: RequestMethod.GET },
      { path: 'robots.txt', method: RequestMethod.GET },
      { path: '.well-known/assetlinks.json', method: RequestMethod.GET },
      { path: 'sitemap.xml', method: RequestMethod.GET },
      { path: 'news-sitemap.xml', method: RequestMethod.GET },
      { path: 'media/:file', method: RequestMethod.GET },
      { path: 'newsroom', method: RequestMethod.GET },
      { path: 'newsroom/app.js', method: RequestMethod.GET },
      { path: 'admin', method: RequestMethod.GET },
      { path: 'admin/app.js', method: RequestMethod.GET },
      { path: 'fonts/:file', method: RequestMethod.GET },
    ],
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  (app.getHttpAdapter().getInstance() as any).set('trust proxy', 1);
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  const app = configureApp(await NestFactory.create(AppModule));
  await app.listen(config.port);
  console.log(`✔ MAVY NEWS API running at http://localhost:${config.port}/api/v1/health`);
  // news posters need our Telugu font: say in the log whether drawing works (Telugu line ≈ 311 px wide)
  posterSelfCheck().then((r) => console.log(`✔ poster check ${JSON.stringify(r)}`)).catch((e) => console.log(`✖ poster check failed: ${e}`));
}

if (require.main === module) bootstrap();
