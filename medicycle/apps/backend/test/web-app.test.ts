import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './helpers.js';

describe('serving the built web app (single origin)', () => {
  let distDir: string;

  beforeAll(() => {
    distDir = mkdtempSync(path.join(tmpdir(), 'medicycle-web-'));
    mkdirSync(path.join(distDir, 'assets'));
    writeFileSync(
      path.join(distDir, 'index.html'),
      '<!doctype html><title>MediCycle</title><div id="root"></div>',
    );
    writeFileSync(path.join(distDir, 'assets', 'index-abc123.js'), 'console.log("app")');
    writeFileSync(path.join(distDir, 'sw.js'), 'self.addEventListener("install", () => {})');
  });

  afterAll(() => rmSync(distDir, { recursive: true, force: true }));

  const app = () => buildApp({ env: { SERVE_WEB: 'true', WEB_DIST_DIR: distDir } });

  it('serves index.html for client-side routes', async () => {
    const res = await request(app()).get('/inventory/123').set('Accept', 'text/html').expect(200);
    expect(res.text).toContain('<div id="root">');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('serves hashed assets with immutable caching and the service worker without caching', async () => {
    const asset = await request(app()).get('/assets/index-abc123.js').expect(200);
    expect(asset.headers['cache-control']).toContain('immutable');
    const sw = await request(app()).get('/sw.js').expect(200);
    expect(sw.headers['cache-control']).toBe('no-cache');
  });

  it('returns 404 envelopes for missing files and unknown API routes instead of index.html', async () => {
    const missing = await request(app()).get('/assets/missing.js').expect(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
    const api = await request(app()).get('/api/v1/unknown').set('Accept', 'text/html').expect(404);
    expect(api.body.error.code).toBe('NOT_FOUND');
  });

  it('does not serve the web app when SERVE_WEB is off', async () => {
    await request(buildApp({ env: { WEB_DIST_DIR: distDir } }))
      .get('/')
      .set('Accept', 'text/html')
      .expect(404);
  });
});
