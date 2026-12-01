import mongoose, { Schema, type InferSchemaType } from 'mongoose';
import { AUDIT_ACTION_NAMES, AUDIT_OUTCOMES, AUDIT_SEVERITIES } from '@medicycle/shared';

const deviceSchema = new Schema(
  {
    browser: { type: String, required: true },
    os: { type: String, required: true },
    deviceType: { type: String, required: true },
  },
  { _id: false },
);

/**
 * Append-only security log. Each event stores the HMAC of its own content plus the previous event's
 * hash, so editing, inserting or deleting an event breaks the chain (see AuditService.verify).
 */
const auditEventSchema = new Schema(
  {
    seq: { type: Number, required: true },
    at: { type: Date, required: true },
    action: { type: String, enum: AUDIT_ACTION_NAMES, required: true },
    severity: { type: String, enum: AUDIT_SEVERITIES, required: true },
    outcome: { type: String, enum: AUDIT_OUTCOMES, required: true },
    actorUserId: { type: Schema.Types.ObjectId, default: null },
    actorRole: { type: String, default: null },
    subjectUserId: { type: Schema.Types.ObjectId, default: null },
    entityType: { type: String, default: null },
    entityId: { type: String, default: null },
    requestId: { type: String, default: null },
    ipHash: { type: String, default: null },
    device: { type: deviceSchema, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
    prevHash: { type: String, required: true },
    hash: { type: String, required: true },
  },
  { versionKey: false, minimize: false },
);

auditEventSchema.index({ seq: -1 }, { unique: true });
auditEventSchema.index({ subjectUserId: 1, seq: -1 });
auditEventSchema.index({ actorUserId: 1, seq: -1 });
auditEventSchema.index({ action: 1, seq: -1 });
auditEventSchema.index({ severity: 1, seq: -1 });
auditEventSchema.index({ at: -1 });

const APPEND_ONLY_ERROR = 'Audit events are append-only';
const blockedQueries = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const;
for (const operation of blockedQueries) {
  auditEventSchema.pre(operation, () => {
    throw new Error(APPEND_ONLY_ERROR);
  });
}
auditEventSchema.pre('save', function () {
  if (!this.isNew) throw new Error(APPEND_ONLY_ERROR);
});

export type AuditEventAttrs = InferSchemaType<typeof auditEventSchema>;

export const AuditEvent = mongoose.model('AuditEvent', auditEventSchema);
