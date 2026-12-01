import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError, type ZodType } from 'zod';
import type { ErrorEnvelope } from '@medicycle/shared';
import { AppError } from '../lib/app-error.js';

interface BodyParserError extends Error {
  type: string;
  status?: number;
}

function isBodyParserError(err: unknown): err is BodyParserError {
  return err instanceof Error && typeof (err as Partial<BodyParserError>).type === 'string';
}

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (isDuplicateKeyError(err)) return new AppError('CONFLICT');
  if (err instanceof ZodError) {
    return new AppError(
      'VALIDATION_ERROR',
      undefined,
      err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }
  if (isBodyParserError(err)) {
    switch (err.type) {
      case 'entity.parse.failed':
        return new AppError('INVALID_JSON');
      case 'entity.too.large':
        return new AppError('PAYLOAD_TOO_LARGE');
      case 'charset.unsupported':
      case 'encoding.unsupported':
        return new AppError('UNSUPPORTED_MEDIA_TYPE');
      default:
        if (err.status && err.status >= 400 && err.status < 500) return new AppError('VALIDATION_ERROR');
    }
  }
  return new AppError('INTERNAL_ERROR');
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError('NOT_FOUND'));
};

/** Converts every error into the standard envelope. Internal details never reach the client. */
export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  const appError = toAppError(err);
  const requestId = String(req.id ?? '');

  if (!(err instanceof AppError) && appError.status >= 500) {
    req.log.error({ err }, 'request failed');
  } else {
    req.log.warn({ code: appError.code }, 'request rejected');
  }

  if (res.headersSent) {
    next(err);
    return;
  }

  const body: ErrorEnvelope = {
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details?.length ? { details: appError.details } : {}),
      requestId,
    },
  };
  if (appError.code === 'RATE_LIMITED') res.setHeader('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(appError.headers ?? {})) res.setHeader(name, value);
  res.status(appError.status).json(body);
};

interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

/** Validates and replaces req.body / req.query / req.params with parsed values. */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req, _res, next) => {
    if (schemas.params) req.params = schemas.params.parse(req.params) as typeof req.params;
    if (schemas.query) {
      // Express 5 exposes req.query as a getter; shadow it with the parsed value.
      Object.defineProperty(req, 'query', {
        value: schemas.query.parse(req.query),
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
    if (schemas.body) req.body = schemas.body.parse(req.body);
    next();
  };
}
