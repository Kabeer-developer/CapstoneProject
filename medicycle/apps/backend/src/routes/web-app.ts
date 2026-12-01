import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';

const API_PATHS = ['/api', '/health'];

/** Serves the built React app with long-lived caching for hashed assets and an SPA fallback. */
export function webAppRouter(distDir: string): Router | null {
  const indexFile = path.join(distDir, 'index.html');
  if (!existsSync(indexFile)) return null;

  const router = Router();
  router.use(
    express.static(distDir, {
      index: false,
      setHeaders(res, filePath) {
        const isHashedAsset = filePath.includes(`${path.sep}assets${path.sep}`);
        res.setHeader('Cache-Control', isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );

  router.use((req, res, next) => {
    const isPageRequest =
      (req.method === 'GET' || req.method === 'HEAD') &&
      !API_PATHS.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`)) &&
      path.extname(req.path) === '' &&
      req.accepts('html') === 'html';
    if (!isPageRequest) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });

  return router;
}
