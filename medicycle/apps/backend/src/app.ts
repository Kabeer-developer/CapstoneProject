import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { API_PREFIX } from '@medicycle/shared';
import type { Env } from './config/env.js';
import { AppError } from './lib/app-error.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { requestLogger } from './middleware/request-logger.js';
import { rejectMongoOperators } from './middleware/sanitize.js';
import { createImageStorage, type ImageStorage } from './modules/uploads/image-storage.js';
import { apiV1Router } from './routes/api-v1.js';
import { healthRouter } from './routes/health.js';
import { webAppRouter } from './routes/web-app.js';

export interface AppDependencies {
  env: Env;
  logger: Logger;
  checkDatabase: () => Promise<boolean>;
  /** Defaults to Cloudinary when configured; tests inject an in-memory fake. */
  images?: ImageStorage;
}

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

export function createApp({
  env,
  logger,
  checkDatabase,
  images = createImageStorage(env),
}: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  // Number of reverse proxies in front of the app (Render = 1) so req.ip and rate limits are correct.
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestLogger(logger));

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          manifestSrc: ["'self'"],
          workerSrc: ["'self'", 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          // Only upgrade when served behind an HTTPS proxy; a local production build runs on http.
          upgradeInsecureRequests: env.isProduction && env.TRUST_PROXY > 0 ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  const allowedOrigins = new Set(env.APP_ORIGIN);
  const corsMiddleware = cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) callback(null, true);
      else callback(new AppError('CORS_NOT_ALLOWED'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Requested-With', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
    maxAge: 600,
  });

  app.use('/health', corsMiddleware, noStore, healthRouter({ environment: env.NODE_ENV, checkDatabase }));

  app.use(
    API_PREFIX,
    corsMiddleware,
    rateLimit({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      limit: env.RATE_LIMIT_MAX,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) => next(new AppError('RATE_LIMITED')),
    }),
    noStore,
    express.json({ limit: env.JSON_BODY_LIMIT }),
    cookieParser(),
    rejectMongoOperators,
    apiV1Router({ env, logger, images }),
  );

  if (env.serveWeb) {
    const web = webAppRouter(env.webDistDir);
    if (web) app.use(web);
    else logger.warn({ webDistDir: env.webDistDir }, 'SERVE_WEB is on but no web build was found');
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
