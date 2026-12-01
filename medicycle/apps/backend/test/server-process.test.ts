import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { validEnvSource } from './helpers.js';

const serverEntry = fileURLToPath(new URL('../src/server.ts', import.meta.url));

async function freePort(): Promise<number> {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as { port: number };
  probe.close();
  await once(probe, 'close');
  return port;
}

let child: ChildProcessWithoutNullStreams | undefined;

function startServer(env: NodeJS.ProcessEnv) {
  const output: string[] = [];
  child = spawn(process.execPath, ['--import', 'tsx', serverEntry], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
  });
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  const exited = once(child, 'exit') as Promise<[number | null, NodeJS.Signals | null]>;
  return { output, text: () => output.join(''), exited };
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('condition not met in time');
}

afterEach(() => {
  if (child && child.exitCode === null) child.kill('SIGKILL');
  child = undefined;
});

describe('server process', () => {
  it('exits with code 1 and names invalid variables without printing their values', async () => {
    const leakedSecret = 'short-leaky-secret';
    const server = startServer({
      ...validEnvSource,
      JWT_ACCESS_SECRET: leakedSecret,
      MONGODB_URI: undefined,
    });
    const [code] = await server.exited;
    expect(code).toBe(1);
    expect(server.text()).toContain('Invalid environment configuration');
    expect(server.text()).toContain('JWT_ACCESS_SECRET must be at least 32 characters');
    expect(server.text()).toContain('MONGODB_URI');
    expect(server.text()).not.toContain(leakedSecret);
  });

  it('serves liveness while the database is unreachable and shuts down gracefully', async () => {
    const port = await freePort();
    const server = startServer({
      ...validEnvSource,
      PORT: String(port),
      LOG_LEVEL: 'info',
      MONGODB_URI: 'mongodb://127.0.0.1:1/unreachable?serverSelectionTimeoutMS=200',
    });
    const base = `http://127.0.0.1:${port}`;

    await waitFor(async () => (await fetch(`${base}/health/live`)).status === 200);
    const ready = await fetch(`${base}/health/ready`);
    expect(ready.status).toBe(503);
    await waitFor(() => Promise.resolve(server.text().includes('MongoDB connection failed; retrying')));

    // Windows cannot deliver catchable POSIX signals; graceful shutdown is verified on Linux CI.
    if (process.platform === 'win32') return;
    child?.kill('SIGTERM');
    const [code] = await server.exited;
    expect(code).toBe(0);
    expect(server.text()).toContain('Shutdown complete');
  });
});
