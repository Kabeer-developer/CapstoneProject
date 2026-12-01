import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, inject } from 'vitest';

/** Connects this test file to its own database on the shared replica set and empties it before each test. */
export function useTestDatabase(): void {
  beforeAll(async () => {
    const base = inject('mongoUri');
    const url = new URL(base);
    url.pathname = `/test_${randomUUID().replaceAll('-', '')}`;
    await mongoose.connect(url.toString(), { serverSelectionTimeoutMS: 10_000 });
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  });

  beforeEach(async () => {
    const collections = await mongoose.connection.db!.collections();
    await Promise.all(collections.map((collection) => collection.deleteMany({})));
  });

  afterAll(async () => {
    await mongoose.connection.db?.dropDatabase();
    await mongoose.disconnect();
  });
}
