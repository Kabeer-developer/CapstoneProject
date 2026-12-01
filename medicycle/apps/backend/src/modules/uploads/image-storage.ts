import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { randomUUID } from 'node:crypto';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';

export interface StoredImageRef {
  publicId: string;
  version: number;
}

export type ImageVariant = 'avatar';

export interface ImageStorage {
  readonly enabled: boolean;
  upload(buffer: Buffer, options: { folder: string; variant: ImageVariant }): Promise<StoredImageRef>;
  destroy(publicId: string): Promise<void>;
  url(image: StoredImageRef, variant: ImageVariant): string | null;
}

/**
 * Named transformations. Each one is generated eagerly at upload time so the Cloudinary account can
 * run with "strict transformations" on (arbitrary on-the-fly transformations refused = no surprise
 * credit usage on the free plan).
 */
export const VARIANTS = {
  avatar: { width: 256, height: 256, crop: 'fill', gravity: 'face', quality: 'auto', format: 'webp' },
} as const;

/** Largest stored original; anything bigger is downscaled on upload. */
const INCOMING_LIMIT = { width: 1600, height: 1600, crop: 'limit' } as const;

/** Cloudinary storage. Assets are `authenticated` (not publicly listable) and delivered via signed URLs. */
export class CloudinaryImageStorage implements ImageStorage {
  readonly enabled = true;

  constructor(private readonly env: Env) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
  }

  upload(
    buffer: Buffer,
    { folder, variant }: { folder: string; variant: ImageVariant },
  ): Promise<StoredImageRef> {
    const { format, ...transformation } = VARIANTS[variant];
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `${this.env.CLOUDINARY_FOLDER}/${folder}`,
          public_id: randomUUID(),
          type: 'authenticated',
          resource_type: 'image',
          overwrite: false,
          transformation: [INCOMING_LIMIT],
          eager: [{ ...transformation, format }],
          eager_async: false,
        },
        (error, result?: UploadApiResponse) => {
          if (error || !result) {
            reject(new AppError('SERVICE_UNAVAILABLE', 'The photo could not be uploaded. Please try again.'));
            return;
          }
          resolve({ publicId: result.public_id, version: result.version });
        },
      );
      stream.end(buffer);
    });
  }

  async destroy(publicId: string): Promise<void> {
    await cloudinary.uploader.destroy(publicId, { type: 'authenticated', invalidate: true });
  }

  url(image: StoredImageRef, variant: ImageVariant): string {
    const { format, ...transformation } = VARIANTS[variant];
    return cloudinary.url(image.publicId, {
      type: 'authenticated',
      sign_url: true,
      secure: true,
      version: image.version,
      transformation: [transformation],
      format,
    });
  }
}

/** Used when Cloudinary credentials are not configured: uploads fail clearly, nothing else breaks. */
export class DisabledImageStorage implements ImageStorage {
  readonly enabled = false;

  upload(): Promise<StoredImageRef> {
    return Promise.reject(
      new AppError('SERVICE_UNAVAILABLE', 'Photo uploads are not configured on this server yet.'),
    );
  }

  destroy(): Promise<void> {
    return Promise.resolve();
  }

  url(): null {
    return null;
  }
}

export function createImageStorage(env: Env): ImageStorage {
  return env.cloudinaryConfigured ? new CloudinaryImageStorage(env) : new DisabledImageStorage();
}
