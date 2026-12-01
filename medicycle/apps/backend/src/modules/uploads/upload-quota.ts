import mongoose, { Schema } from 'mongoose';
import { AppError } from '../../lib/app-error.js';

const uploadQuotaSchema = new Schema(
  {
    key: { type: String, required: true },
    count: { type: Number, required: true, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
uploadQuotaSchema.index({ key: 1 }, { unique: true });
uploadQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const UploadQuota = mongoose.model('UploadQuota', uploadQuotaSchema);

/**
 * Atomically counts one upload for the user today (UTC) and rejects it above the limit. Keeps
 * Cloudinary usage inside the free plan even if a client misbehaves.
 */
export async function consumeUploadQuota(userId: string, limit: number, now = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  const expiresAt = new Date(`${day}T00:00:00.000Z`);
  expiresAt.setUTCDate(expiresAt.getUTCDate() + 2);
  try {
    await UploadQuota.findOneAndUpdate(
      { key: `${userId}:${day}`, count: mongoose.trusted({ $lt: limit }) },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
      { upsert: true },
    );
  } catch (err) {
    // The filter no longer matches once the limit is reached, so the upsert hits the unique key.
    if ((err as { code?: number }).code === 11000) {
      throw new AppError('QUOTA_EXCEEDED', `You can upload up to ${limit} photos per day.`);
    }
    throw err;
  }
}
