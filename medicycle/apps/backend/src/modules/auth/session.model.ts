import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';

export const SESSION_REVOKE_REASONS = [
  'logout',
  'logout_all',
  'revoked_by_user',
  'password_changed',
  'refresh_token_reuse',
  'account_suspended',
  'account_deactivated',
] as const;
export type SessionRevokeReason = (typeof SESSION_REVOKE_REASONS)[number];

/**
 * One document per login ("token family"). The refresh token rotates on every use; only hashes are
 * stored. Hashes of already-rotated tokens are kept so a replayed old token revokes the family.
 */
const sessionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    currentTokenHash: { type: String, required: true, select: false },
    previousTokenHash: { type: String, default: null, select: false },
    previousRotatedAt: { type: Date, default: null },
    rotatedTokenHashes: { type: [String], default: [], select: false },
    browser: { type: String, default: 'Unknown browser', maxlength: 60 },
    os: { type: String, default: 'Unknown OS', maxlength: 60 },
    deviceType: { type: String, enum: ['desktop', 'mobile', 'tablet', 'unknown'], default: 'unknown' },
    lastUsedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, enum: [...SESSION_REVOKE_REASONS, null], default: null },
  },
  { timestamps: true },
);

sessionSchema.index({ user: 1, revokedAt: 1 });
// MongoDB removes sessions once they expire; revoked ones stay until then for reuse detection.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type SessionAttrs = InferSchemaType<typeof sessionSchema>;
export type SessionDocument = HydratedDocument<SessionAttrs>;

export const Session = mongoose.model('Session', sessionSchema);
