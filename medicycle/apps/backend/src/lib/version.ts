import { readFileSync } from 'node:fs';

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

const commit = process.env.RENDER_GIT_COMMIT?.slice(0, 7);

export const APP_VERSION = commit ? `${readVersion()}+${commit}` : readVersion();
