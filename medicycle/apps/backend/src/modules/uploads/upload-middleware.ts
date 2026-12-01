import type { RequestHandler } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import multer from 'multer';
import { AppError } from '../../lib/app-error.js';

export const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Accepts one image in `field`, kept in memory (never written to local disk). */
export function singleImageUpload(field: string, maxMegabytes: number): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: Math.round(maxMegabytes * 1024 * 1024), files: 1, fields: 5, parts: 6 },
  }).single(field);

  return (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      next(new AppError('UNSUPPORTED_MEDIA_TYPE', 'Send the photo as multipart/form-data.'));
      return;
    }
    upload(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          next(new AppError('PAYLOAD_TOO_LARGE', `Photos must be ${maxMegabytes} MB or smaller.`));
        } else {
          next(new AppError('VALIDATION_ERROR', `Upload one photo in the "${field}" field.`));
        }
        return;
      }
      if (err) {
        next(err);
        return;
      }
      if (!req.file) {
        next(
          new AppError('VALIDATION_ERROR', `Upload one photo in the "${field}" field.`, [
            { path: field, message: 'Choose a photo' },
          ]),
        );
        return;
      }
      next();
    });
  };
}

/** Checks the real file signature; the client-declared MIME type and extension are not trusted. */
export async function assertImageBuffer(buffer: Buffer): Promise<void> {
  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !ALLOWED_IMAGE_TYPES.has(detected.mime)) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'Upload a JPEG, PNG or WebP image.');
  }
}
