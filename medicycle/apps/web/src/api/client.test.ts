import { http, HttpResponse } from 'msw/http';
import { delay } from 'msw/utils/delay';
import { describe, expect, it } from 'vitest';
import { server } from '../test/server';
import { ApiError, apiClient, toApiError } from './client';
import { fetchReadiness } from './health';
import { shouldRetry } from './query-client';

const readyBody = {
  status: 'ready',
  checks: { database: 'up' },
  version: '0.1.0',
  environment: 'test',
  timestamp: new Date().toISOString(),
};

async function captureError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error('expected request to fail');
}

describe('apiClient error mapping', () => {
  it('maps the standard error envelope, including field details and request id', async () => {
    server.use(
      http.post('*/api/v1/things', () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Some of the submitted data is invalid.',
              details: [{ path: 'name', message: 'Too short' }],
              requestId: 'req-42',
            },
          },
          { status: 400 },
        ),
      ),
    );
    const error = await captureError(apiClient.post('/things', { name: 'x' }));
    expect(error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, requestId: 'req-42' });
    expect(error.fieldError('name')).toBe('Too short');
    expect(error.isRetryable).toBe(false);
  });

  it('falls back to status-based codes when the body is not an envelope', async () => {
    server.use(
      http.get('*/api/v1/things', () =>
        HttpResponse.text('<html>Bad gateway</html>', {
          status: 502,
          headers: { 'X-Request-Id': 'proxy-1' },
        }),
      ),
    );
    const error = await captureError(apiClient.get('/things'));
    expect(error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 502, requestId: 'proxy-1' });
    expect(error.isRetryable).toBe(true);
  });

  it('maps rate limiting and auth statuses', async () => {
    server.use(http.get('*/api/v1/limited', () => new HttpResponse(null, { status: 429 })));
    expect((await captureError(apiClient.get('/limited'))).code).toBe('RATE_LIMITED');
    server.use(http.get('*/api/v1/private', () => new HttpResponse(null, { status: 401 })));
    expect((await captureError(apiClient.get('/private'))).code).toBe('UNAUTHORIZED');
  });

  it('maps network failures to NETWORK_ERROR', async () => {
    server.use(http.get('*/api/v1/things', () => HttpResponse.error()));
    const error = await captureError(apiClient.get('/things'));
    expect(error.code).toBe('NETWORK_ERROR');
    expect(error.message).toMatch(/Cannot reach the server/);
    expect(error.isRetryable).toBe(true);
  });

  it('maps timeouts to TIMEOUT', async () => {
    server.use(
      http.get('*/api/v1/slow', async () => {
        await delay(200);
        return HttpResponse.json({});
      }),
    );
    const error = await captureError(apiClient.get('/slow', { timeout: 20 }));
    expect(error.code).toBe('TIMEOUT');
  });

  it('wraps non-HTTP errors as UNKNOWN_ERROR', () => {
    expect(toApiError(new Error('boom')).code).toBe('UNKNOWN_ERROR');
  });

  it('sends credentials and the X-Requested-With header', async () => {
    let requestedWith: string | null = null;
    server.use(
      http.get('*/api/v1/echo', ({ request }) => {
        requestedWith = request.headers.get('x-requested-with');
        return HttpResponse.json({ ok: true });
      }),
    );
    await apiClient.get('/echo');
    expect(requestedWith).toBe('XMLHttpRequest');
    expect(apiClient.defaults.withCredentials).toBe(true);
  });
});

describe('fetchReadiness', () => {
  it('returns readiness for 200 and treats 503 as a valid not-ready answer', async () => {
    server.use(http.get('*/health/ready', () => HttpResponse.json(readyBody)));
    expect((await fetchReadiness()).status).toBe('ready');

    server.use(
      http.get('*/health/ready', () =>
        HttpResponse.json(
          { ...readyBody, status: 'not_ready', checks: { database: 'down' } },
          { status: 503 },
        ),
      ),
    );
    expect((await fetchReadiness()).checks.database).toBe('down');
  });

  it('rejects unexpected payloads', async () => {
    server.use(http.get('*/health/ready', () => HttpResponse.json({ hello: 'world' })));
    await expect(fetchReadiness()).rejects.toMatchObject({ code: 'UNKNOWN_ERROR' });
  });
});

describe('shouldRetry', () => {
  it('retries transient failures a limited number of times but never client errors', () => {
    const network = new ApiError('NETWORK_ERROR', 'x');
    const forbidden = new ApiError('FORBIDDEN', 'x', 403);
    expect(shouldRetry(0, network)).toBe(true);
    expect(shouldRetry(1, network)).toBe(true);
    expect(shouldRetry(2, network)).toBe(false);
    expect(shouldRetry(0, forbidden)).toBe(false);
  });
});
