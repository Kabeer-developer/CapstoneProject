import mongoose from 'mongoose';
import { ADMIN_ROLES } from '@medicycle/shared';
import { withLock } from '../../db/system-lock.js';
import { AppError } from '../../lib/app-error.js';
import type { AuditService, RequestContext } from '../audit/audit.service.js';
import { ADMIN_ROSTER_LOCK, revokeUserSessions } from '../auth/auth.service.js';
import { User, type UserDocument } from '../users/user.model.js';

const { trusted } = mongoose;

/**
 * Suspends a user: blocks sign-in, invalidates access tokens and revokes every session.
 * Runs under the admin-roster lock so two admins cannot suspend each other at the same time and
 * leave the platform without an active administrator.
 */
export async function suspendUser(
  actorId: string,
  targetId: string,
  reason: string,
  audit: AuditService,
  ctx: RequestContext = {},
): Promise<UserDocument> {
  const denied = (code: string) =>
    audit.record({
      action: 'admin.user.suspended',
      outcome: 'denied',
      actor: { id: actorId },
      subjectUserId: targetId,
      metadata: { reason: code },
      context: ctx,
    });

  if (actorId === targetId) {
    await denied('self_suspension');
    throw new AppError('CONFLICT', 'You cannot suspend your own account.');
  }

  let actorRole: string | null = null;
  let changed = false;
  try {
    const target = await withLock(ADMIN_ROSTER_LOCK, async (session) => {
      const [actor, found] = await Promise.all([
        User.findById(actorId).session(session),
        User.findById(targetId).session(session),
      ]);
      if (!actor || actor.status !== 'active' || !ADMIN_ROLES.includes(actor.role)) {
        throw new AppError('FORBIDDEN');
      }
      actorRole = actor.role;
      if (!found) throw new AppError('NOT_FOUND', 'User not found.');
      if (found.role === 'SUPERADMIN' && actor.role !== 'SUPERADMIN') {
        throw new AppError('FORBIDDEN', 'Only a super admin can suspend another super admin.');
      }
      if (found.status === 'deactivated') throw new AppError('CONFLICT', 'This account is deactivated.');
      if (found.status === 'suspended') return found;

      if (ADMIN_ROLES.includes(found.role)) {
        const otherActiveAdmins = await User.countDocuments({
          _id: trusted({ $ne: found._id }),
          role: trusted({ $in: ADMIN_ROLES }),
          status: 'active',
        }).session(session);
        if (otherActiveAdmins === 0) {
          throw new AppError('CONFLICT', 'You cannot suspend the last active administrator.');
        }
      }

      const now = new Date();
      found.status = 'suspended';
      found.suspendedAt = now;
      found.suspensionReason = reason;
      found.tokenVersion += 1;
      await found.save({ session });
      await revokeUserSessions(found._id, 'account_suspended', { session, now });
      changed = true;
      return found;
    });
    if (changed) {
      await audit.record({
        action: 'admin.user.suspended',
        actor: { id: actorId, role: actorRole },
        subjectUserId: target._id,
        metadata: { reason },
        context: ctx,
      });
    }
    return target;
  } catch (err) {
    if (err instanceof AppError && err.code !== 'NOT_FOUND') await denied(err.code.toLowerCase());
    throw err;
  }
}

export async function unsuspendUser(
  actorId: string,
  targetId: string,
  audit: AuditService,
  ctx: RequestContext = {},
): Promise<UserDocument> {
  const [actor, target] = await Promise.all([User.findById(actorId), User.findById(targetId)]);
  if (!actor || actor.status !== 'active' || !ADMIN_ROLES.includes(actor.role))
    throw new AppError('FORBIDDEN');
  if (!target) throw new AppError('NOT_FOUND', 'User not found.');
  if (target.role === 'SUPERADMIN' && actor.role !== 'SUPERADMIN') {
    throw new AppError('FORBIDDEN', 'Only a super admin can change another super admin.');
  }
  if (target.status !== 'suspended') return target;

  const updated = await User.findOneAndUpdate(
    { _id: target._id, status: 'suspended' },
    {
      $set: {
        status: 'active',
        suspendedAt: null,
        suspensionReason: null,
        failedLoginCount: 0,
        lockUntil: null,
      },
    },
    { returnDocument: 'after' },
  );
  if (updated) {
    await audit.record({
      action: 'admin.user.unsuspended',
      actor: { id: actor._id, role: actor.role },
      subjectUserId: updated._id,
      context: ctx,
    });
  }
  return updated ?? target;
}
