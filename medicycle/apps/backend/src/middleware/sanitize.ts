import type { RequestHandler } from 'express';
import { AppError } from '../lib/app-error.js';

const MAX_DEPTH = 20;

/** Returns the path of the first key that could be interpreted as a MongoDB operator. */
export function findUnsafeKey(value: unknown, path = '', depth = 0): string | null {
  if (depth > MAX_DEPTH) return path || '(root)';
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = findUnsafeKey(item, `${path}[${index}]`, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      const keyPath = path ? `${path}.${key}` : key;
      if (key.startsWith('$') || key.includes('.') || key === '__proto__') return keyPath;
      const found = findUnsafeKey(item, keyPath, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** Rejects request bodies and query strings containing `$` / dotted keys (NoSQL injection). */
export const rejectMongoOperators: RequestHandler = (req, _res, next) => {
  for (const [source, value] of [
    ['body', req.body as unknown],
    ['query', req.query as unknown],
  ] as const) {
    const unsafe = findUnsafeKey(value);
    if (unsafe) {
      next(
        new AppError('VALIDATION_ERROR', undefined, [
          { path: `${source}.${unsafe}`, message: 'Field names may not start with "$" or contain "."' },
        ]),
      );
      return;
    }
  }
  next();
};
