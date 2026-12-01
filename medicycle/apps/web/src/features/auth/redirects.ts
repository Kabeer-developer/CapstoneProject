/**
 * Returns `next` only if it is a same-origin relative path; anything else (absolute URLs,
 * protocol-relative `//evil`, backslash tricks, javascript:) falls back to the default.
 */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  if (!next || next.length > 2048) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if (next.includes('\\') || [...next].some((char) => char.charCodeAt(0) < 0x20)) return fallback;
  try {
    const url = new URL(next, 'https://medicycle.invalid');
    if (url.origin !== 'https://medicycle.invalid') return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

export function loginPathFor(pathname: string, search = ''): string {
  return `/login?next=${encodeURIComponent(`${pathname}${search}`)}`;
}
