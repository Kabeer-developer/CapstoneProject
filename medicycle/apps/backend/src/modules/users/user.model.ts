import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { ROLES, USER_STATUSES } from '@medicycle/shared';

const avatarSchema = new Schema(
  {
    publicId: { type: String, required: true },
    version: { type: Number, required: true },
  },
  { _id: false },
);

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true, default: 'USER' },
    status: { type: String, enum: USER_STATUSES, required: true, default: 'active' },
    /** Bumped to invalidate every access token issued before (password change, logout-all, suspension). */
    tokenVersion: { type: Number, required: true, default: 0 },
    failedLoginCount: { type: Number, required: true, default: 0 },
    lockUntil: { type: Date, default: null },
    phone: { type: String, default: null, maxlength: 20 },
    /** Free-text approximate area (e.g. neighbourhood or city). Never exact coordinates. */
    area: { type: String, default: null, maxlength: 100 },
    avatar: { type: avatarSchema, default: null },
    passwordChangedAt: { type: Date, default: null },
    suspendedAt: { type: Date, default: null },
    suspensionReason: { type: String, default: null, maxlength: 500 },
    deactivatedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ role: 1, status: 1 });

export type UserAttrs = InferSchemaType<typeof userSchema>;
export type UserDocument = HydratedDocument<UserAttrs>;

export const User = mongoose.model('User', userSchema);
