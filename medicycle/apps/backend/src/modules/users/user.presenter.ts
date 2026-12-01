import type { PublicUser } from '@medicycle/shared';
import type { ImageStorage } from '../uploads/image-storage.js';
import type { UserDocument } from './user.model.js';

/** The only user shape that leaves the API. Never includes hashes, counters or token versions. */
export function toPublicUser(user: UserDocument, images: ImageStorage): PublicUser {
  return {
    id: user.id as string,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    phone: user.phone ?? null,
    area: user.area ?? null,
    avatarUrl: user.avatar ? images.url(user.avatar, 'avatar') : null,
    createdAt: (user.createdAt ?? new Date()).toISOString(),
  };
}
