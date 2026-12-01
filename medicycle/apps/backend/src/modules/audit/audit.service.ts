import { createHmac, randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import mongoose, { Types } from 'mongoose';
import type { Request } from 'express';
import {
  AUDIT_ACTIONS,
  SECURITY_ACTIVITY_ACTIONS,
  type AuditAction,
  type AuditEventPage,
  type AuditEventView,
  type AuditOutcome,
  type AuditQuery,
  type AuditSeverity,
  type AuditUserRef,
  type AuditVerifyResult,
  type SecurityActivityItem,
} from '@medicycle/shared';
import type { Logger } from 'pino';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { parseUserAgent } from '../auth/device.js';
import { User } from '../users/user.model.js';
import { AuditEvent, type AuditEventAttrs } from './audit.model.js';
import { redactMetadata, stableStringify } from './redact.js';

export const GENESIS_HASH = '0'.repeat(64);
const MAX_APPEND_ATTEMPTS = 25;
const { trusted } = mongoose;

/** Who/where a request came from. IPs are only ever stored as keyed hashes. */
export interface RequestContext {
  requestId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export function requestContext(req: Request): RequestContext {
  return {
    requestId: req.id ? String(req.id) : null,
    ip: req.ip ?? null,
    userAgent: req.get('user-agent') ?? null,
  };
}

export interface AuditActor {
  id: string | Types.ObjectId;
  role?: string | null;
}

export interface AuditInput {
  action: AuditAction;
  outcome?: AuditOutcome;
  severity?: AuditSeverity;
  actor?: AuditActor | null;
  subjectUserId?: string | Types.ObjectId | null;
  entity?: { type: string; id?: string | Types.ObjectId | null };
  metadata?: Record<string, unknown>;
  context?: RequestContext;
}

type StoredEvent = AuditEventAttrs & { _id: Types.ObjectId };

const toId = (value: string | Types.ObjectId | null | undefined) =>
  value ? (typeof value === 'string' ? new Types.ObjectId(value) : value) : null;

/** The exact fields covered by an event's hash, in a canonical shape. */
function hashPayload(event: Omit<AuditEventAttrs, 'hash'>): string {
  return stableStringify({
    seq: event.seq,
    at: new Date(event.at).toISOString(),
    action: event.action,
    severity: event.severity,
    outcome: event.outcome,
    actorUserId: event.actorUserId ? String(event.actorUserId) : null,
    actorRole: event.actorRole ?? null,
    subjectUserId: event.subjectUserId ? String(event.subjectUserId) : null,
    entityType: event.entityType ?? null,
    entityId: event.entityId ?? null,
    requestId: event.requestId ?? null,
    ipHash: event.ipHash ?? null,
    device: event.device
      ? { browser: event.device.browser, os: event.device.os, deviceType: event.device.deviceType }
      : null,
    metadata: event.metadata ?? {},
    prevHash: event.prevHash,
  });
}

function startOfDay(value: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : new Date(value);
}

function endExclusive(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(new Date(value).getTime() + 1);
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

export class AuditService {
  private readonly key: string;

  constructor(
    env: Env,
    private readonly logger: Logger,
  ) {
    this.key = env.auditSecret;
  }

  private hmac(value: string): string {
    return createHmac('sha256', this.key).update(value).digest('hex');
  }

  /** Short keyed hash for correlating values (IPs, unknown emails) without storing them. */
  fingerprint(kind: string, value: string): string {
    return this.hmac(`${kind}:${value}`).slice(0, 24);
  }

  computeHash(event: Omit<AuditEventAttrs, 'hash'>): string {
    return this.hmac(hashPayload(event));
  }

  /**
   * Writes an event and never throws: a logging failure must not break sign-in or other user actions.
   * Failures are reported to the application log instead.
   */
  async record(input: AuditInput): Promise<void> {
    try {
      await this.append(input);
    } catch (err) {
      this.logger.error({ err, action: input.action }, 'failed to write audit event');
    }
  }

  /** Appends to the chain. Concurrent writers race on the unique `seq`; the loser re-reads the head. */
  async append(input: AuditInput): Promise<StoredEvent> {
    const context = input.context ?? {};
    const base = {
      at: new Date(),
      action: input.action,
      severity: input.severity ?? AUDIT_ACTIONS[input.action],
      outcome: input.outcome ?? 'success',
      actorUserId: toId(input.actor?.id),
      actorRole: input.actor?.role ?? null,
      subjectUserId: toId(input.subjectUserId),
      entityType: input.entity?.type ?? null,
      entityId: input.entity?.id ? String(input.entity.id) : null,
      requestId: context.requestId ?? null,
      ipHash: context.ip ? this.fingerprint('ip', context.ip) : null,
      device: context.userAgent ? parseUserAgent(context.userAgent) : null,
      metadata: redactMetadata(input.metadata),
    };

    for (let attempt = 1; attempt <= MAX_APPEND_ATTEMPTS; attempt += 1) {
      const head = await AuditEvent.findOne().sort({ seq: -1 }).select({ seq: 1, hash: 1 }).lean();
      const event = { ...base, seq: (head?.seq ?? 0) + 1, prevHash: head?.hash ?? GENESIS_HASH };
      try {
        const created = await AuditEvent.create({ ...event, hash: this.computeHash(event) });
        return created.toObject() as StoredEvent;
      } catch (err) {
        if ((err as { code?: number }).code !== 11000) throw err;
        await sleep(randomInt(1, 5 * attempt));
      }
    }
    throw new Error('Could not append audit event after repeated contention');
  }

  /**
   * Recomputes every hash and link. The oldest stored event anchors the chain (older events may have
   * been pruned by the retention job); everything after it must link perfectly.
   */
  async verify(): Promise<AuditVerifyResult> {
    let checked = 0;
    let previous: StoredEvent | null = null;
    const result = (ok: boolean, brokenAtSeq: number | null, reason: string | null): AuditVerifyResult => ({
      ok,
      checked,
      headSeq: previous?.seq ?? null,
      brokenAtSeq,
      reason,
      verifiedAt: new Date().toISOString(),
    });

    const cursor = AuditEvent.find().sort({ seq: 1 }).lean<StoredEvent>().cursor();
    for await (const event of cursor) {
      checked += 1;
      if (previous) {
        if (event.seq !== previous.seq + 1) {
          await cursor.close();
          return result(false, previous.seq + 1, `Event ${previous.seq + 1} is missing`);
        }
        if (event.prevHash !== previous.hash) {
          await cursor.close();
          return result(false, event.seq, `Event ${event.seq} does not link to event ${previous.seq}`);
        }
      } else if (event.seq === 1 && event.prevHash !== GENESIS_HASH) {
        await cursor.close();
        return result(false, 1, 'The first event does not start the chain');
      }
      const { hash, _id, ...content } = event;
      void _id;
      if (this.computeHash(content) !== hash) {
        await cursor.close();
        return result(false, event.seq, `Event ${event.seq} was modified`);
      }
      previous = event;
    }
    return result(true, null, null);
  }

  async list(query: AuditQuery): Promise<AuditEventPage> {
    const filter: Record<string, unknown> = {};
    if (query.user) {
      const userId = await this.resolveUser(query.user);
      if (!userId) return { events: [], nextCursor: null };
      filter.$or = [{ actorUserId: userId }, { subjectUserId: userId }];
    }
    if (query.action) filter.action = query.action;
    if (query.severity?.length) filter.severity = trusted({ $in: query.severity });
    if (query.entityType) filter.entityType = query.entityType;
    if (query.entityId) filter.entityId = query.entityId;
    if (query.from || query.to) {
      filter.at = trusted({
        ...(query.from ? { $gte: startOfDay(query.from) } : {}),
        ...(query.to ? { $lt: endExclusive(query.to) } : {}),
      });
    }
    if (query.cursor) filter.seq = trusted({ $lt: Number(query.cursor) });

    const docs = await AuditEvent.find(filter)
      .sort({ seq: -1 })
      .limit(query.limit + 1)
      .lean<StoredEvent[]>();
    const page = docs.slice(0, query.limit);
    const users = await this.userRefs(page.flatMap((e) => [e.actorUserId, e.subjectUserId]));
    return {
      events: page.map((event) => this.toView(event, users)),
      nextCursor: docs.length > query.limit && page.length ? String(page[page.length - 1]!.seq) : null,
    };
  }

  async get(id: string): Promise<AuditEventView> {
    const event = await AuditEvent.findById(id).lean<StoredEvent>();
    if (!event) throw new AppError('NOT_FOUND', 'Audit event not found.');
    return this.toView(event, await this.userRefs([event.actorUserId, event.subjectUserId]));
  }

  /** A user's own security history: minimal fields only. */
  async securityActivity(
    userId: string,
    { cursor, limit }: { cursor?: string; limit: number },
  ): Promise<{ events: SecurityActivityItem[]; nextCursor: string | null }> {
    const filter: Record<string, unknown> = {
      subjectUserId: new Types.ObjectId(userId),
      action: trusted({ $in: SECURITY_ACTIVITY_ACTIONS }),
    };
    if (cursor) filter.seq = trusted({ $lt: Number(cursor) });
    const docs = await AuditEvent.find(filter)
      .sort({ seq: -1 })
      .limit(limit + 1)
      .lean<StoredEvent[]>();
    const page = docs.slice(0, limit);
    return {
      events: page.map((event) => ({
        id: event._id.toHexString(),
        at: new Date(event.at).toISOString(),
        action: event.action as AuditAction,
        severity: event.severity as AuditSeverity,
        outcome: event.outcome as AuditOutcome,
        device: event.device
          ? { browser: event.device.browser, os: event.device.os, deviceType: event.device.deviceType }
          : null,
        byAdministrator: Boolean(
          event.actorUserId && event.subjectUserId && !event.actorUserId.equals(event.subjectUserId),
        ),
      })),
      nextCursor: docs.length > limit && page.length ? String(page[page.length - 1]!.seq) : null,
    };
  }

  private async resolveUser(value: string): Promise<Types.ObjectId | null> {
    if (/^[a-f0-9]{24}$/i.test(value)) return new Types.ObjectId(value);
    const user = await User.findOne({ email: value.toLowerCase() }).select({ _id: 1 }).lean();
    return user?._id ?? null;
  }

  private async userRefs(ids: Array<Types.ObjectId | null | undefined>): Promise<Map<string, AuditUserRef>> {
    const unique = [...new Set(ids.filter(Boolean).map((id) => String(id)))];
    if (unique.length === 0) return new Map();
    const users = await User.find({ _id: trusted({ $in: unique.map((id) => new Types.ObjectId(id)) }) })
      .select({ name: 1, email: 1 })
      .lean();
    return new Map(users.map((u) => [String(u._id), { id: String(u._id), name: u.name, email: u.email }]));
  }

  private toView(event: StoredEvent, users: Map<string, AuditUserRef>): AuditEventView {
    const ref = (id: Types.ObjectId | null | undefined): AuditUserRef | null =>
      id ? (users.get(String(id)) ?? { id: String(id), name: null, email: null }) : null;
    return {
      id: event._id.toHexString(),
      seq: event.seq,
      at: new Date(event.at).toISOString(),
      action: event.action as AuditAction,
      severity: event.severity as AuditSeverity,
      outcome: event.outcome as AuditOutcome,
      actor: ref(event.actorUserId),
      actorRole: event.actorRole ?? null,
      subject: ref(event.subjectUserId),
      entityType: event.entityType ?? null,
      entityId: event.entityId ?? null,
      requestId: event.requestId ?? null,
      ipHash: event.ipHash ?? null,
      device: event.device
        ? { browser: event.device.browser, os: event.device.os, deviceType: event.device.deviceType }
        : null,
      metadata: (event.metadata ?? {}) as Record<string, unknown>,
      hash: event.hash,
      prevHash: event.prevHash,
    };
  }
}
