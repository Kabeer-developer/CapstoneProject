// Fallback local MongoDB when Docker is unavailable: a persistent single-node replica set
// (transactions supported) using the mongodb-memory-server binary. Data lives in .data/mongo.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const PORT = Number(process.env.LOCAL_MONGO_PORT ?? 27017);
const dbPath = fileURLToPath(new URL('../.data/mongo', import.meta.url));
mkdirSync(dbPath, { recursive: true });

const replSet = await MongoMemoryReplSet.create({
  replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
  instanceOpts: [{ port: PORT, dbPath, ip: '127.0.0.1' }],
});

console.log(`Local MongoDB replica set running at ${replSet.getUri('medicycle')}`);
console.log(`Data directory: ${dbPath}`);
console.log('Press Ctrl+C to stop.');

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await replSet.stop({ doCleanup: false, force: false });
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
