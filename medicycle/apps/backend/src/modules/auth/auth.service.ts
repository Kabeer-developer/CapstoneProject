import mongoose, { Types } from 'mongoose';
import {
  ADMIN_ROLES,
  type AuthResponse,
  type ChangePasswordInput,
  type DeactivateAccountInput,
  type LoginInput,
  type RegisterInput,
  type SessionInfo,
} from '@medicycle/shared';
import type { Logger } from 'pino';
import type { Env } from '../../config/env.js';
import { withLock } from '../../db/system-lock.js';
import { AppError } from '../../lib/app-error.js';
import type { AuditService, RequestContext } from '../audit/audit.service.js';
import type { ImageStorage } from '../uploads/image-storage.js';
import { User, type UserDocument } from '../users/user.model.js';
import { toPublicUser } from '../users/user.presenter.js';
import { parseUserAgent } from './device.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './passwords.js';
import { Session, type SessionRevokeReason } from './session.model.js';
import {
  generateRefreshToken,
  hashRefreshToken,
  parseRefreshToken,
  safeEqual,
  signAccessToken,
} from './tokens.js';

export interface IssuedAuth {
  response: AuthResponse;
  /** Present when a new refresh token must be set as the cookie. */
  refreshToken?: string;
}

export const ADMIN_ROSTER_LOCK = 'admin-roster';
const { trusted } = mongoose;

function revokedSessionError(reason: string | null | undefined): AppError {
  if (reason === 'account_suspended') return new AppError('ACCOUNT_SUSPENDED');
  if (reason === 'account_deactivated') return new AppError('ACCOUNT_DEACTIVATED');
  return new AppError('SESSION_EXPIRED');
}

function statusError(status: string): AppError | null {
  if (status === 'suspended') return new AppError('ACCOUNT_SUSPENDED');
  if (status === 'deactivated') return new AppError('ACCOUNT_DEACTIVATED');
  return null;
}

export async function revokeUserSessions(
  userId: Types.ObjectId | string,
  reason: SessionRevokeReason,
  options: { exceptSessionId?: string; session?: mongoose.ClientSession; now?: Date } = {},
): Promise<number> {
  const filter: Record<string, unknown> = { user: userId, revokedAt: null };
  if (options.exceptSessionId) filter._id = trusted({ $ne: new Types.ObjectId(options.exceptSessionId) });
  const result = await Session.updateMany(
    filter,
    { $set: { revokedAt: options.now ?? new Date(), revokedReason: reason } },
    { session: options.session },
  );
  return result.modifiedCount;
}

const actorOf = (user: UserDocument) => ({ id: user._id, role: user.role });

export class AuthService {
  constructor(
    private readonly env: Env,
    private readonly images: ImageStorage,
    private readonly logger: Logger,
    private readonly audit: AuditService,
  ) {}

  private hash(token: string): string {
    return hashRefreshToken(token, this.env.JWT_REFRESH_SECRET);
  }

  private issueAccess(user: UserDocument, sessionId: string, now: Date): AuthResponse {
    const { token, expiresAt } = signAccessToken(
      { sub: user.id as string, sid: sessionId, tv: user.tokenVersion, role: user.role },
      this.env.JWT_ACCESS_SECRET,
      this.env.ACCESS_TOKEN_TTL,
      now,
    );
    return {
      accessToken: token,
      accessTokenExpiresAt: expiresAt.toISOString(),
      user: toPublicUser(user, this.images),
    };
  }

  private async startSession(
    user: UserDocument,
    ctx: RequestContext,
  ): Promise<IssuedAuth & { sessionId: string }> {
    const now = new Date();
    const sessionId = new Types.ObjectId();
    const refreshToken = generateRefreshToken(sessionId.toHexString());
    await Session.create({
      _id: sessionId,
      user: user._id,
      currentTokenHash: this.hash(refreshToken),
      ...parseUserAgent(ctx.userAgent ?? undefined),
      lastUsedAt: now,
      expiresAt: new Date(now.getTime() + this.env.REFRESH_TOKEN_TTL * 1000),
    });
    return {
      response: this.issueAccess(user, sessionId.toHexString(), now),
      refreshToken,
      sessionId: sessionId.toHexString(),
    };
  }

  async register(input: RegisterInput, ctx: RequestContext = {}): Promise<IssuedAuth> {
    const passwordHash = await hashPassword(input.password, this.env.BCRYPT_ROUNDS);
    let user: UserDocument;
    try {
      // Role and status are never taken from input: every self-registered account is an active USER.
      user = await User.create({ name: input.name, email: input.email, passwordHash, role: 'USER' });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        throw new AppError('CONFLICT', 'An account with this email already exists.', [
          { path: 'email', message: 'An account with this email already exists' },
        ]);
      }
      throw err;
    }
    const issued = await this.startSession(user, ctx);
    await this.audit.record({
      action: 'auth.register',
      actor: actorOf(user),
      subjectUserId: user._id,
      entity: { type: 'session', id: issued.sessionId },
      context: ctx,
    });
    return issued;
  }

  async login(input: LoginInput, ctx: RequestContext = {}): Promise<IssuedAuth> {
    const now = new Date();
    const user = await User.findOne({ email: input.email }).select('+passwordHash');
    if (!user) {
      await verifyAgainstDummy(input.password, this.env.BCRYPT_ROUNDS);
      await this.audit.record({
        action: 'auth.login.failure',
        outcome: 'failure',
        metadata: { reason: 'unknown_email', emailRef: this.audit.fingerprint('email', input.email) },
        context: ctx,
      });
      throw new AppError('INVALID_CREDENTIALS');
    }
    if (user.lockUntil && user.lockUntil > now) {
      await this.audit.record({
        action: 'auth.login.locked',
        outcome: 'denied',
        subjectUserId: user._id,
        context: ctx,
      });
      throw this.lockedError(user.lockUntil, now);
    }

    if (!(await verifyPassword(input.password, user.passwordHash))) {
      const { attempts, locked } = await this.recordFailedLogin(user._id, now);
      await this.audit.record({
        action: 'auth.login.failure',
        outcome: 'failure',
        subjectUserId: user._id,
        metadata: { reason: 'wrong_password', attempts },
        context: ctx,
      });
      if (locked) {
        await this.audit.record({
          action: 'auth.lockout',
          outcome: 'denied',
          subjectUserId: user._id,
          metadata: { attempts, lockMinutes: this.env.LOCKOUT_MINUTES },
          context: ctx,
        });
      }
      throw new AppError('INVALID_CREDENTIALS');
    }

    // Status is only revealed to someone who knows the password.
    const blocked = statusError(user.status);
    if (blocked) {
      await this.audit.record({
        action: 'auth.login.blocked',
        outcome: 'denied',
        subjectUserId: user._id,
        metadata: { status: user.status },
        context: ctx,
      });
      throw blocked;
    }

    if (user.failedLoginCount > 0 || user.lockUntil) {
      await User.updateOne({ _id: user._id }, { $set: { failedLoginCount: 0, lockUntil: null } });
      user.failedLoginCount = 0;
      user.lockUntil = null;
    }
    const issued = await this.startSession(user, ctx);
    await this.audit.record({
      action: 'auth.login.success',
      actor: actorOf(user),
      subjectUserId: user._id,
      entity: { type: 'session', id: issued.sessionId },
      context: ctx,
    });
    return issued;
  }

  private lockedError(lockUntil: Date, now: Date): AppError {
    const seconds = Math.max(1, Math.ceil((lockUntil.getTime() - now.getTime()) / 1000));
    const minutes = Math.ceil(seconds / 60);
    return new AppError(
      'ACCOUNT_LOCKED',
      `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      { headers: { 'Retry-After': String(seconds) } },
    );
  }

  private async recordFailedLogin(
    userId: Types.ObjectId,
    now: Date,
  ): Promise<{ attempts: number; locked: boolean }> {
    const updated = await User.findByIdAndUpdate(
      userId,
      { $inc: { failedLoginCount: 1 } },
      { returnDocument: 'after', projection: { failedLoginCount: 1 } },
    );
    const attempts = updated?.failedLoginCount ?? 0;
    if (attempts < this.env.LOGIN_MAX_ATTEMPTS) return { attempts, locked: false };

    const lockUntil = new Date(now.getTime() + this.env.LOCKOUT_MINUTES * 60 * 1000);
    const result = await User.updateOne(
      { _id: userId, failedLoginCount: trusted({ $gte: this.env.LOGIN_MAX_ATTEMPTS }) },
      { $set: { lockUntil, failedLoginCount: 0 } },
    );
    return { attempts, locked: result.modifiedCount > 0 };
  }

  /**
   * Rotates the refresh token. Presenting the token that was replaced moments ago (another tab racing
   * us) gets a new access token without rotation; presenting any older token is treated as theft and
   * revokes the whole session family.
   */
  async refresh(refreshToken: unknown, ctx: RequestContext = {}): Promise<IssuedAuth> {
    const parsed = parseRefreshToken(refreshToken);
    if (!parsed || typeof refreshToken !== 'string') throw new AppError('SESSION_EXPIRED');
    const now = new Date();
    const session = await Session.findById(parsed.sessionId).select(
      '+currentTokenHash +previousTokenHash +rotatedTokenHashes',
    );
    if (!session) throw new AppError('SESSION_EXPIRED');

    const hash = this.hash(refreshToken);
    const isCurrent = safeEqual(hash, session.currentTokenHash);
    const isPrevious = safeEqual(hash, session.previousTokenHash);

    if (session.revokedAt) {
      throw isCurrent || isPrevious
        ? revokedSessionError(session.revokedReason)
        : new AppError('SESSION_EXPIRED');
    }
    if (session.expiresAt <= now) throw new AppError('SESSION_EXPIRED');

    const withinGrace =
      isPrevious &&
      session.previousRotatedAt !== null &&
      session.previousRotatedAt !== undefined &&
      now.getTime() - session.previousRotatedAt.getTime() <= this.env.REFRESH_REUSE_GRACE_SECONDS * 1000;

    if (!isCurrent && !withinGrace) {
      const reused = isPrevious || session.rotatedTokenHashes.some((old) => safeEqual(old, hash));
      if (reused) {
        await Session.updateOne(
          { _id: session._id, revokedAt: null },
          { $set: { revokedAt: now, revokedReason: 'refresh_token_reuse' } },
        );
        this.logger.warn(
          { userId: session.user.toHexString(), sessionId: session.id as string },
          'refresh token reuse detected; session revoked',
        );
        await this.audit.record({
          action: 'auth.refresh.reuse_detected',
          outcome: 'denied',
          subjectUserId: session.user,
          entity: { type: 'session', id: session._id },
          context: ctx,
        });
      }
      throw new AppError('SESSION_EXPIRED');
    }

    const user = await User.findById(session.user);
    if (!user) throw new AppError('SESSION_EXPIRED');
    const blocked = statusError(user.status);
    if (blocked) {
      await revokeUserSessions(
        user._id,
        user.status === 'suspended' ? 'account_suspended' : 'account_deactivated',
      );
      throw blocked;
    }

    if (isCurrent) {
      const nextToken = generateRefreshToken(session.id as string);
      const rotated = await Session.findOneAndUpdate(
        { _id: session._id, currentTokenHash: hash, revokedAt: null },
        {
          $set: {
            currentTokenHash: this.hash(nextToken),
            previousTokenHash: hash,
            previousRotatedAt: now,
            lastUsedAt: now,
            expiresAt: new Date(now.getTime() + this.env.REFRESH_TOKEN_TTL * 1000),
          },
          $push: { rotatedTokenHashes: { $each: [hash], $slice: -50 } },
        },
        { returnDocument: 'after' },
      );
      if (rotated)
        return { response: this.issueAccess(user, session.id as string, now), refreshToken: nextToken };
      // A concurrent request rotated (or revoked) this session between our read and write.
      const latest = await Session.findById(session._id);
      if (!latest || latest.revokedAt) throw revokedSessionError(latest?.revokedReason);
    } else {
      await Session.updateOne({ _id: session._id }, { $set: { lastUsedAt: now } });
    }
    return { response: this.issueAccess(user, session.id as string, now) };
  }

  /** Revokes the session behind a refresh token. Silent for unknown or invalid tokens. */
  async logout(refreshToken: unknown, ctx: RequestContext = {}): Promise<void> {
    const parsed = parseRefreshToken(refreshToken);
    if (!parsed || typeof refreshToken !== 'string') return;
    const session = await Session.findById(parsed.sessionId).select('+currentTokenHash +previousTokenHash');
    if (!session || session.revokedAt) return;
    const hash = this.hash(refreshToken);
    if (safeEqual(hash, session.currentTokenHash) || safeEqual(hash, session.previousTokenHash)) {
      await Session.updateOne(
        { _id: session._id },
        { $set: { revokedAt: new Date(), revokedReason: 'logout' } },
      );
      await this.audit.record({
        action: 'auth.logout',
        actor: { id: session.user },
        subjectUserId: session.user,
        entity: { type: 'session', id: session._id },
        context: ctx,
      });
    }
  }

  async logoutAll(user: UserDocument, ctx: RequestContext = {}): Promise<void> {
    const sessionsRevoked = await revokeUserSessions(user._id, 'logout_all');
    await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } });
    await this.audit.record({
      action: 'auth.logout_all',
      actor: actorOf(user),
      subjectUserId: user._id,
      metadata: { sessionsRevoked },
      context: ctx,
    });
  }

  async listSessions(userId: string, currentSessionId: string): Promise<SessionInfo[]> {
    const sessions = await Session.find({
      user: userId,
      revokedAt: null,
      expiresAt: trusted({ $gt: new Date() }),
    }).sort({ lastUsedAt: -1 });
    return sessions.map((session) => ({
      id: session.id as string,
      browser: session.browser,
      os: session.os,
      deviceType: session.deviceType,
      createdAt: (session.createdAt ?? session.lastUsedAt).toISOString(),
      lastUsedAt: session.lastUsedAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      current: session.id === currentSessionId,
    }));
  }

  /** Users can only revoke their own sessions; anyone else's id looks like it does not exist. */
  async revokeSession(user: UserDocument, sessionId: string, ctx: RequestContext = {}): Promise<void> {
    const result = await Session.updateOne(
      { _id: sessionId, user: user._id, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'revoked_by_user' } },
    );
    if (result.matchedCount === 0) {
      const foreign = await Session.findOne({ _id: sessionId, user: trusted({ $ne: user._id }) }).select({
        user: 1,
      });
      if (foreign) {
        await this.audit.record({
          action: 'authz.idor_blocked',
          outcome: 'denied',
          actor: actorOf(user),
          subjectUserId: foreign.user,
          entity: { type: 'session', id: sessionId },
          metadata: { operation: 'revoke_session' },
          context: ctx,
        });
      }
      throw new AppError('NOT_FOUND', 'Session not found.');
    }
    await this.audit.record({
      action: 'auth.session.revoked',
      actor: actorOf(user),
      subjectUserId: user._id,
      entity: { type: 'session', id: sessionId },
      context: ctx,
    });
  }

  async changePassword(
    userId: string,
    sessionId: string,
    input: ChangePasswordInput,
    ctx: RequestContext = {},
  ): Promise<AuthResponse> {
    const user = await User.findById(userId).select('+passwordHash');
    if (!user) throw new AppError('UNAUTHORIZED');
    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
      await this.audit.record({
        action: 'auth.password.changed',
        outcome: 'failure',
        actor: actorOf(user),
        subjectUserId: user._id,
        metadata: { reason: 'wrong_current_password' },
        context: ctx,
      });
      throw new AppError('VALIDATION_ERROR', 'Your current password is incorrect.', [
        { path: 'currentPassword', message: 'Current password is incorrect' },
      ]);
    }
    const now = new Date();
    const passwordHash = await hashPassword(input.newPassword, this.env.BCRYPT_ROUNDS);
    const updated = await User.findByIdAndUpdate(
      userId,
      { $set: { passwordHash, passwordChangedAt: now }, $inc: { tokenVersion: 1 } },
      { returnDocument: 'after' },
    );
    if (!updated) throw new AppError('UNAUTHORIZED');
    const otherSessionsRevoked = await revokeUserSessions(userId, 'password_changed', {
      exceptSessionId: sessionId,
      now,
    });
    await this.audit.record({
      action: 'auth.password.changed',
      actor: actorOf(updated),
      subjectUserId: updated._id,
      metadata: { otherSessionsRevoked },
      context: ctx,
    });
    return this.issueAccess(updated, sessionId, now);
  }

  async deactivate(userId: string, input: DeactivateAccountInput, ctx: RequestContext = {}): Promise<void> {
    const user = await User.findById(userId).select('+passwordHash');
    if (!user) throw new AppError('UNAUTHORIZED');
    if (!(await verifyPassword(input.password, user.passwordHash))) {
      throw new AppError('VALIDATION_ERROR', 'Your password is incorrect.', [
        { path: 'password', message: 'Password is incorrect' },
      ]);
    }

    const apply = async (session?: mongoose.ClientSession) => {
      const now = new Date();
      await User.updateOne(
        { _id: user._id },
        { $set: { status: 'deactivated', deactivatedAt: now }, $inc: { tokenVersion: 1 } },
        { session },
      );
      await revokeUserSessions(user._id, 'account_deactivated', { session, now });
    };

    if (ADMIN_ROLES.includes(user.role)) {
      try {
        await withLock(ADMIN_ROSTER_LOCK, async (session) => {
          const otherAdmins = await User.countDocuments({
            _id: trusted({ $ne: user._id }),
            role: trusted({ $in: ADMIN_ROLES }),
            status: 'active',
          }).session(session);
          if (otherAdmins === 0) {
            throw new AppError(
              'CONFLICT',
              'You are the last active administrator. Appoint another administrator before deactivating.',
            );
          }
          await apply(session);
        });
      } catch (err) {
        if (err instanceof AppError && err.code === 'CONFLICT') {
          await this.audit.record({
            action: 'account.deactivated',
            outcome: 'denied',
            actor: actorOf(user),
            subjectUserId: user._id,
            metadata: { reason: 'last_active_admin' },
            context: ctx,
          });
        }
        throw err;
      }
    } else {
      await apply();
    }
    await this.audit.record({
      action: 'account.deactivated',
      actor: actorOf(user),
      subjectUserId: user._id,
      context: ctx,
    });
  }
}
