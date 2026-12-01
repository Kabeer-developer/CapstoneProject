import {
  authResponseSchema,
  type AuthResponse,
  type ChangePasswordInput,
  type DeactivateAccountInput,
  type LoginInput,
  type PublicUser,
  type RegisterInput,
  type SessionInfo,
  publicUserSchema,
  sessionListSchema,
  type UpdateProfileInput,
} from '@medicycle/shared';
import { z } from 'zod';
import { apiClient } from '../../api/client';

const userEnvelope = z.object({ user: publicUserSchema });

export async function loginRequest(input: LoginInput): Promise<AuthResponse> {
  const res = await apiClient.post<unknown>('/auth/login', input, { skipAuth: true });
  return authResponseSchema.parse(res.data);
}

export async function registerRequest(input: RegisterInput): Promise<AuthResponse> {
  const res = await apiClient.post<unknown>('/auth/register', input, { skipAuth: true });
  return authResponseSchema.parse(res.data);
}

export async function refreshRequest(): Promise<AuthResponse> {
  const res = await apiClient.post<unknown>('/auth/refresh', null, { skipAuth: true });
  return authResponseSchema.parse(res.data);
}

export async function logoutRequest(): Promise<void> {
  await apiClient.post('/auth/logout', null, { skipAuth: true });
}

export async function logoutAllRequest(): Promise<void> {
  await apiClient.post('/auth/logout-all');
}

export async function fetchSessions(): Promise<SessionInfo[]> {
  const res = await apiClient.get<unknown>('/auth/sessions');
  return sessionListSchema.parse(res.data).sessions;
}

export async function revokeSessionRequest(id: string): Promise<void> {
  await apiClient.delete(`/auth/sessions/${encodeURIComponent(id)}`);
}

export async function fetchMe(): Promise<PublicUser> {
  const res = await apiClient.get<unknown>('/users/me');
  return userEnvelope.parse(res.data).user;
}

export async function updateProfileRequest(input: UpdateProfileInput): Promise<PublicUser> {
  const res = await apiClient.patch<unknown>('/users/me', input);
  return userEnvelope.parse(res.data).user;
}

export async function uploadAvatarRequest(file: Blob, filename: string): Promise<PublicUser> {
  const form = new FormData();
  form.append('avatar', file, filename);
  const res = await apiClient.put<unknown>('/users/me/avatar', form, { timeout: 60_000 });
  return userEnvelope.parse(res.data).user;
}

export async function removeAvatarRequest(): Promise<PublicUser> {
  const res = await apiClient.delete<unknown>('/users/me/avatar');
  return userEnvelope.parse(res.data).user;
}

export async function changePasswordRequest(input: ChangePasswordInput): Promise<AuthResponse> {
  const res = await apiClient.post<unknown>('/users/me/password', input);
  return authResponseSchema.parse(res.data);
}

export async function deactivateRequest(input: DeactivateAccountInput): Promise<void> {
  await apiClient.post('/users/me/deactivate', input);
}
