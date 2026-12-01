import type { Server } from 'node:http';
import { createApp } from './app.js';
import { EnvValidationError, loadEnvFile, parseEnv, type Env } from './config/env.js';
import { connectWithRetry, disconnectDatabase, pingDatabase } from './db/mongo.js';
import { createLogger } from './lib/logger.js';
import { APP_VERSION } from './lib/version.js';

loadEnvFile();

let env: Env;
try {
  env = parseEnv();
} catch (err) {
  if (err instanceof EnvValidationError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

const logger = createLogger({
  level: env.LOG_LEVEL,
  pretty: env.NODE_ENV === 'development' && Boolean(process.stdout.isTTY),
});

const app = createApp({ env, logger, checkDatabase: () => pingDatabase() });
const connectAbort = new AbortController();

const server: Server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV, version: APP_VERSION }, 'MediCycle API listening');
});
server.on('error', (err) => {
  logger.fatal({ err }, 'HTTP server failed to start');
  process.exit(1);
});

// The server starts immediately so /health/live works; /health/ready stays 503 until Mongo is up.
connectWithRetry(env.MONGODB_URI, logger, { signal: connectAbort.signal }).catch((err: unknown) => {
  if (!connectAbort.signal.aborted) logger.error({ err }, 'MongoDB connection gave up');
});

let shuttingDown = false;

function shutdown(reason: string, exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ reason }, 'Shutting down gracefully');
  connectAbort.abort();

  const forceTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    server.closeAllConnections();
    process.exit(1);
  }, env.SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();

  server.close(() => {
    disconnectDatabase()
      .catch((err: unknown) => logger.error({ err }, 'Error while closing MongoDB'))
      .finally(() => {
        logger.info('Shutdown complete');
        logger.flush();
        process.exit(exitCode);
      });
  });
  server.closeIdleConnections();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => {
  logger.fatal({ err }, 'Unhandled promise rejection');
  shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  shutdown('uncaughtException', 1);
});
