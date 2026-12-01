import { healthReadySchema, type HealthReady } from '@medicycle/shared';
import { ApiError, apiClient, apiOrigin } from './client';

/** Fetches backend readiness. A 503 is a valid answer (database down), not a failure. */
export async function fetchReadiness(signal?: AbortSignal): Promise<HealthReady> {
  const response = await apiClient.get<unknown>('/health/ready', {
    baseURL: apiOrigin(),
    signal,
    validateStatus: (status) => status === 200 || status === 503,
  });
  const parsed = healthReadySchema.safeParse(response.data);
  if (!parsed.success) {
    throw new ApiError('UNKNOWN_ERROR', 'The server sent an unexpected health response.', response.status);
  }
  return parsed.data;
}
