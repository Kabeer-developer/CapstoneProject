import mongoose, { Schema } from 'mongoose';

/**
 * Singleton documents used to serialize transactions that must not run concurrently
 * (e.g. last-admin checks). Two transactions writing the same lock document conflict,
 * so MongoDB aborts one and `withTransaction` retries it against fresh data.
 */
const systemLockSchema = new Schema(
  {
    _id: { type: String, required: true },
    version: { type: Number, default: 0 },
  },
  { versionKey: false },
);

export const SystemLock = mongoose.model('SystemLock', systemLockSchema);

export async function withLock<T>(
  name: string,
  work: (session: mongoose.ClientSession) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(async () => {
      await SystemLock.updateOne({ _id: name }, { $inc: { version: 1 } }, { upsert: true, session });
      result = await work(session);
    });
    return result as T;
  } finally {
    await session.endSession();
  }
}
