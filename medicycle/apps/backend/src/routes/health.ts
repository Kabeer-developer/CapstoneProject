import { Router } from 'express';
import type { HealthLive, HealthReady } from '@medicycle/shared';
import { APP_VERSION } from '../lib/version.js';

export interface HealthDependencies {
  environment: string;
  checkDatabase: () => Promise<boolean>;
}

export function healthRouter({ environment, checkDatabase }: HealthDependencies): Router {
  const router = Router();

  router.get('/live', (_req, res) => {
    const body: HealthLive = {
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
    res.json(body);
  });

  router.get('/ready', async (_req, res) => {
    const databaseUp = await checkDatabase().catch(() => false);
    const body: HealthReady = {
      status: databaseUp ? 'ready' : 'not_ready',
      checks: { database: databaseUp ? 'up' : 'down' },
      version: APP_VERSION,
      environment,
      timestamp: new Date().toISOString(),
    };
    res.status(databaseUp ? 200 : 503).json(body);
  });

  return router;
}
