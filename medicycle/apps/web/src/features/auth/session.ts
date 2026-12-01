import type { AuthResponse } from '@medicycle/shared';
import { type ApiError, setAuthHandlers, toApiError } from '../../api/client';
import { logoutRequest, refreshRequest } from './auth-api';
import { useAuthStore } from './auth-store';

const REFRESH_LOCK = 'medicycle-auth-refresh';
const CHANNEL_NAME = 'medicycle-auth';

type AuthMessage = { type: 'signed-out'; notice: string | null } | { type: 'signed-in' };

let channel: BroadcastChannel | null = null;
let inFlightRefresh: Promise<AuthResponse> | null = null;

function broadcast(message: AuthMessage): void {
  channel?.postMessage(message);
}

/** Runs `work` while holding a cross-tab lock so tabs never rotate the refresh token at the same time. */
function withRefreshLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks?.request ? locks.request(REFRESH_LOCK, work) : work();
}

/** Messages for sign-outs the user did not ask for. */
export function signOutNotice(error: ApiError): string | null {
  if (error.code === 'ACCOUNT_SUSPENDED' || error.code === 'ACCOUNT_DEACTIVATED') return error.message;
  if (error.code === 'SESSION_EXPIRED' || error.code === 'UNAUTHORIZED') {
    return 'Your session has ended. Please sign in again.';
  }
  return null;
}

/** Clears local auth state in this tab and tells other tabs. */
export function endSession(notice: string | null = null, { broadcastToTabs = true } = {}): void {
  useAuthStore.getState().clear(notice);
  if (broadcastToTabs) broadcast({ type: 'signed-out', notice });
}

export function startSession(auth: AuthResponse): void {
  useAuthStore.getState().setSession(auth);
  broadcast({ type: 'signed-in' });
}

/**
 * Gets a new access token from the refresh cookie. Concurrent callers share one request, and the
 * Web Locks API serializes refreshes across tabs. A 401/403 ends the session (with a reason); network
 * failures leave the session alone so offline users are not signed out.
 */
export function refreshSession(): Promise<AuthResponse> {
  inFlightRefresh ??= withRefreshLock(refreshRequest)
    .then((auth) => {
      useAuthStore.getState().setSession(auth);
      return auth;
    })
    .catch((error: unknown) => {
      const apiError = toApiError(error);
      if (apiError.status === 401 || apiError.status === 403) {
        const wasSignedIn = useAuthStore.getState().status === 'authenticated';
        endSession(wasSignedIn || apiError.status === 403 ? signOutNotice(apiError) : null);
      }
      throw apiError;
    })
    .finally(() => {
      inFlightRefresh = null;
    });
  return inFlightRefresh;
}

/** Called once on page load: restores the session from the httpOnly refresh cookie if there is one. */
export async function restoreSession(): Promise<void> {
  try {
    await refreshSession();
  } catch (error) {
    // Offline or server down on load: show the signed-out UI but keep the cookie for next time.
    if (useAuthStore.getState().status === 'loading') useAuthStore.getState().clear(null);
    if (toApiError(error).isRetryable) {
      useAuthStore.setState({
        notice: 'We could not reach the server to restore your session. Try again shortly.',
      });
    }
  }
}

/** User-initiated sign out of this browser. */
export async function signOut(notice: string | null = null): Promise<void> {
  try {
    await logoutRequest();
  } catch {
    // Even if the server is unreachable, the local session must end.
  }
  endSession(notice);
}

/** Wires the API client to the auth store and keeps tabs in sync. Call once at startup. */
export function installAuth(): () => void {
  setAuthHandlers({
    getAccessToken: () => useAuthStore.getState().accessToken,
    refresh: async () => (await refreshSession()).accessToken,
    onForcedSignOut: (error) => endSession(signOutNotice(error)),
  });

  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<AuthMessage>) => {
      const message = event.data;
      if (message.type === 'signed-out' && useAuthStore.getState().status !== 'anonymous') {
        endSession(message.notice, { broadcastToTabs: false });
      } else if (message.type === 'signed-in' && useAuthStore.getState().status !== 'authenticated') {
        void refreshSession().catch(() => undefined);
      }
    };
  }

  return () => {
    setAuthHandlers(null);
    channel?.close();
    channel = null;
  };
}
