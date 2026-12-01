import type { UpdateProfileInput } from '@medicycle/shared';
import type { Logger } from 'pino';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import type { ImageStorage } from '../uploads/image-storage.js';
import { assertImageBuffer } from '../uploads/upload-middleware.js';
import { consumeUploadQuota } from '../uploads/upload-quota.js';
import { User, type UserDocument } from './user.model.js';

export class ProfileService {
  constructor(
    private readonly env: Env,
    private readonly images: ImageStorage,
    private readonly logger: Logger,
  ) {}

  async update(userId: string, input: UpdateProfileInput): Promise<UserDocument> {
    const updated = await User.findByIdAndUpdate(
      userId,
      { $set: input },
      { returnDocument: 'after', runValidators: true },
    );
    if (!updated) throw new AppError('UNAUTHORIZED');
    return updated;
  }

  async setAvatar(userId: string, file: Buffer): Promise<UserDocument> {
    await assertImageBuffer(file);
    if (!this.images.enabled) {
      throw new AppError('SERVICE_UNAVAILABLE', 'Photo uploads are not configured on this server yet.');
    }
    await consumeUploadQuota(userId, this.env.UPLOAD_USER_DAILY_LIMIT);

    const stored = await this.images.upload(file, { folder: 'avatars', variant: 'avatar' });
    let previous: UserDocument | null;
    try {
      previous = await User.findByIdAndUpdate(
        userId,
        { $set: { avatar: stored } },
        { returnDocument: 'before' },
      );
    } catch (err) {
      await this.safeDestroy(stored.publicId);
      throw err;
    }
    if (!previous) {
      await this.safeDestroy(stored.publicId);
      throw new AppError('UNAUTHORIZED');
    }
    if (previous.avatar?.publicId) await this.safeDestroy(previous.avatar.publicId);
    return (await User.findById(userId)) ?? previous;
  }

  async removeAvatar(userId: string): Promise<UserDocument> {
    const previous = await User.findByIdAndUpdate(
      userId,
      { $set: { avatar: null } },
      { returnDocument: 'before' },
    );
    if (!previous) throw new AppError('UNAUTHORIZED');
    if (previous.avatar?.publicId) await this.safeDestroy(previous.avatar.publicId);
    return (await User.findById(userId)) ?? previous;
  }

  /** Storage cleanup must never fail the user's request; orphans are removed by a later cleanup job. */
  private async safeDestroy(publicId: string): Promise<void> {
    try {
      await this.images.destroy(publicId);
    } catch (err) {
      this.logger.warn({ publicId, reason: (err as Error).message }, 'failed to delete stored image');
    }
  }
}
