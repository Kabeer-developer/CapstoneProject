import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import {
  ERROR_CODES,
  ERROR_MESSAGES,
  REQUEST_ID_HEADER,
  SIGN_OUT_ERROR_CODES,
  errorEnvelopeSchema,
  type ErrorCode,
  type ErrorDetail,
} from '@medicycle/shared';

export const API_BASE_URL: string = import.meta.env.VITE_API_URL || '/api/v1';
export const REQUEST_TIMEOUT_MS = 15_000;

/** Normalized error thrown by every API call. `code` drives UX decisions; `message` is user-safe. */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status?: number,
    readonly details?: ErrorDetail[],
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get isRetryable(): boolean {
    return (
      this.code === 'NETWORK_ERROR' ||
      this.code === 'TIMEOUT' ||
      this.code === 'SERVICE_UNAVAILABLE' ||
      (this.status !== undefined && this.status >= 500)
    );
  }

  fieldError(path: string): string | undefined {
    return this.details?.find((detail) => detail.path === path)?.message;
  }
}

const STATUS_CODES: Record<number, ErrorCode> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  423: 'ACCOUNT_LOCKED',
  429: 'RATE_LIMITED',
  502: 'SERVICE_UNAVAILABLE',
  503: 'SERVICE_UNAVAILABLE',
  504: 'TIMEOUT',
};

function codeForStatus(status: number): ErrorCode {
  return STATUS_CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'UNKNOWN_ERROR');
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (!axios.isAxiosError(error)) {
    return new ApiError(ERROR_CODES.UNKNOWN_ERROR, ERROR_MESSAGES.UNKNOWN_ERROR);
  }
  const axiosError = error as AxiosError;
  const response = axiosError.response;

  if (!response) {
    const timedOut = axiosError.code === 'ECONNABORTED' || axiosError.code === 'ETIMEDOUT';
    const code: ErrorCode = timedOut ? 'TIMEOUT' : 'NETWORK_ERROR';
    return new ApiError(code, ERROR_MESSAGES[code]);
  }

  const headerRequestId = response.headers?.[REQUEST_ID_HEADER] as string | undefined;
  const envelope = errorEnvelopeSchema.safeParse(response.data);
  if (envelope.success) {
    const { code, message, details, requestId } = envelope.data.error;
    return new ApiError(code as ErrorCode, message, response.status, details, requestId);
  }

  const code = codeForStatus(response.status);
  return new ApiError(code, ERROR_MESSAGES[code], response.status, undefined, headerRequestId);
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  withCredentials: true,
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
});

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Do not attach the access token or attempt a refresh (used by the auth endpoints themselves). */
    skipAuth?: boolean;
    /** Internal: this request has already been retried after a token refresh. */
    _retriedAfterRefresh?: boolean;
  }
}

/** Hooks the auth/session module installs, keeping this client free of auth-state imports. */
export interface AuthHandlers {
  getAccessToken: () => string | null;
  /** Obtains a fresh access token (serialized across tabs); rejects if the session is gone. */
  refresh: () => Promise<string>;
  /** Called when the server says the account can no longer use the app (suspended, deactivated, ...). */
  onForcedSignOut: (error: ApiError) => void;
}

let authHandlers: AuthHandlers | null = null;

export function setAuthHandlers(handlers: AuthHandlers | null): void {
  authHandlers = handlers;
}

apiClient.interceptors.request.use((config) => {
  const token = config.skipAuth ? null : authHandlers?.getAccessToken();
  if (token && !config.headers.Authorization) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    const apiError = toApiError(error);
    const config = axios.isAxiosError(error)
      ? (error.config as InternalAxiosRequestConfig | undefined)
      : undefined;

    if (!authHandlers || !config || config.skipAuth) throw apiError;

    // An expired/invalidated access token: refresh once and replay the request.
    if (apiError.code === 'UNAUTHORIZED' && !config._retriedAfterRefresh && authHandlers.getAccessToken()) {
      const token = await authHandlers.refresh();
      config._retriedAfterRefresh = true;
      config.headers.Authorization = `Bearer ${token}`;
      return apiClient.request(config);
    }

    if (SIGN_OUT_ERROR_CODES.includes(apiError.code)) authHandlers.onForcedSignOut(apiError);
    throw apiError;
  },
);

/** Origin that hosts the API (same origin in production; health checks live outside /api/v1). */
export function apiOrigin(): string {
  return new URL(API_BASE_URL, window.location.origin).origin;
}
