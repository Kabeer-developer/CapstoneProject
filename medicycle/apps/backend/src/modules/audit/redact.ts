const SENSITIVE_KEY =
  /pass(word)?|token|secret|authori[sz]ation|cookie|otp|signature|api[-_]?key|card|cvv|hash/i;
const JWT_LIKE = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/;
const MAX_DEPTH = 3;
const MAX_KEYS = 20;
const MAX_ARRAY = 20;
const MAX_STRING = 200;
const MAX_BYTES = 2048;

export const REDACTED = '[REDACTED]';

function clean(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (JWT_LIKE.test(value)) return REDACTED;
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && 'toHexString' in value && typeof value.toHexString === 'function') {
    return (value as { toHexString: () => string }).toHexString();
  }
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map((item) => clean(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, MAX_KEYS)) {
      if (key.startsWith('$') || key.includes('.')) continue;
      out[key] = SENSITIVE_KEY.test(key) ? REDACTED : clean(item, depth + 1);
    }
    return out;
  }
  return null;
}

/**
 * Makes audit metadata safe and small: secrets and token-looking values are replaced, strings,
 * arrays and nesting are capped, and the whole object is bounded so the log fits Atlas M0.
 */
export function redactMetadata(metadata: Record<string, unknown> | undefined): Record<string, unknown> {
  const cleaned = (clean(metadata ?? {}, 0) ?? {}) as Record<string, unknown>;
  if (Buffer.byteLength(JSON.stringify(cleaned)) > MAX_BYTES) return { truncated: true };
  return cleaned;
}

/** JSON with object keys sorted at every level, so the same data always hashes the same way. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
}
