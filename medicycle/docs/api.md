# MediCycle AI - API reference

Base URL: `/api/v1` (same origin as the web app in production). Health checks live outside the
versioned prefix under `/health`.

## Conventions

- JSON request and response bodies (`Content-Type: application/json`), max body size
  `JSON_BODY_LIMIT` (default 100 kB).
- Every response carries `X-Request-Id`. Send your own well-formed id
  (`[A-Za-z0-9._-]{8,64}`) to correlate logs; otherwise one is generated.
- API responses are `Cache-Control: no-store`.
- Rate limiting: `RATE_LIMIT_MAX` requests per `RATE_LIMIT_WINDOW_MS` per client IP across
  `/api/*`, reported with IETF `RateLimit` / `RateLimit-Policy` headers. Health checks are exempt.
- CORS: only origins listed in `APP_ORIGIN` are allowed (credentials enabled). Other origins get
  `403 CORS_NOT_ALLOWED`.
- Field names starting with `$` or containing `.` are rejected in bodies and query strings
  (`400 VALIDATION_ERROR`).

## Error envelope

All failures use one shape (schema: `errorEnvelopeSchema` in `packages/shared`):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Some of the submitted data is invalid.",
    "details": [{ "path": "name", "message": "Too small: expected string to have >=2 characters" }],
    "requestId": "6f1c2a8e-4b0e-4a59-9a59-3f0c7b1e2d4f"
  }
}
```

| Code                     | HTTP | When                                                                    |
| ------------------------ | ---- | ----------------------------------------------------------------------- |
| `VALIDATION_ERROR`       | 400  | Body/query/params failed validation (`details` lists fields)            |
| `INVALID_JSON`           | 400  | Malformed JSON body                                                     |
| `UNAUTHORIZED`           | 401  | Missing, invalid or expired access token - refresh and retry once       |
| `INVALID_CREDENTIALS`    | 401  | Wrong email or password (same response for unknown emails)              |
| `SESSION_EXPIRED`        | 401  | Refresh token missing, expired, revoked or reused - sign in again       |
| `FORBIDDEN`              | 403  | Signed in but the role is not allowed                                   |
| `CSRF_FAILED`            | 403  | Cookie endpoint called without an allowed `Origin` + `X-Requested-With` |
| `ACCOUNT_SUSPENDED`      | 403  | Account suspended by an administrator                                   |
| `ACCOUNT_DEACTIVATED`    | 403  | Account deactivated by its owner                                        |
| `CORS_NOT_ALLOWED`       | 403  | Request from an origin not in `APP_ORIGIN`                              |
| `NOT_FOUND`              | 404  | Unknown route or resource (also used for other users' resources)        |
| `CONFLICT`               | 409  | State conflict (duplicate email, last administrator, ...)               |
| `PAYLOAD_TOO_LARGE`      | 413  | Body or upload above its limit                                          |
| `UNSUPPORTED_MEDIA_TYPE` | 415  | Unsupported charset/encoding, or an upload that is not JPEG/PNG/WebP    |
| `ACCOUNT_LOCKED`         | 423  | Too many failed sign-ins; `Retry-After` says when to try again          |
| `RATE_LIMITED`           | 429  | Rate limit exceeded                                                     |
| `QUOTA_EXCEEDED`         | 429  | Daily per-user quota reached (uploads)                                  |
| `INTERNAL_ERROR`         | 500  | Unexpected server error (no internal details exposed)                   |
| `SERVICE_UNAVAILABLE`    | 503  | Dependency unavailable or not configured (e.g. Cloudinary)              |

The web client additionally produces `NETWORK_ERROR`, `TIMEOUT` and `UNKNOWN_ERROR` locally; the
server never sends them.

## Health

### `GET /health/live`

Process liveness. Never touches the database.

```json
{ "status": "ok", "uptimeSeconds": 42, "timestamp": "2026-12-01T04:30:00.000Z" }
```

### `GET /health/ready`

Readiness: `200` when MongoDB answers a ping within 2 s, otherwise `503` with the same shape.

```json
{
  "status": "ready",
  "checks": { "database": "up" },
  "version": "0.1.0",
  "environment": "development",
  "timestamp": "2026-12-01T04:30:00.000Z"
}
```

`status` is `ready` | `not_ready`; `checks.database` is `up` | `down`.

## API root

### `GET /api/v1`

```json
{ "name": "MediCycle AI", "apiVersion": "v1", "version": "0.1.0" }
```

## Authentication (`/api/v1/auth`)

Signed-in requests send `Authorization: Bearer <accessToken>`. The refresh token is never in a
response body: it is set as the `mc_rt` cookie (`HttpOnly; SameSite=Strict; Path=/api/v1/auth`,
plus `Secure` in production).

`AuthResponse`:

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIs...",
  "accessTokenExpiresAt": "2026-12-01T05:43:14.000Z",
  "user": {
    "id": "6b0e5a7a6c9174eebdfa1e2e",
    "name": "Asha Rao",
    "email": "asha@example.com",
    "role": "USER",
    "status": "active",
    "phone": null,
    "area": "Koramangala, Bengaluru",
    "avatarUrl": null,
    "createdAt": "2026-12-01T05:26:18.389Z"
  }
}
```

| Method & path               | Auth                   | Body                                                  | Success                                                                                          | Notable errors                                                                                        |
| --------------------------- | ---------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `POST /auth/register`       | none (auth rate limit) | `{ name, email, password }` - no other fields allowed | `201 AuthResponse` + cookie                                                                      | `400`, `409 CONFLICT` (email taken, `details[0].path = "email"`)                                      |
| `POST /auth/login`          | none (auth rate limit) | `{ email, password }`                                 | `200 AuthResponse` + cookie                                                                      | `401 INVALID_CREDENTIALS`, `423 ACCOUNT_LOCKED`, `403 ACCOUNT_SUSPENDED / ACCOUNT_DEACTIVATED`, `429` |
| `POST /auth/refresh`        | cookie + CSRF headers  | -                                                     | `200 AuthResponse` (+ rotated cookie)                                                            | `401 SESSION_EXPIRED` (cookie cleared), `403 ACCOUNT_*`, `403 CSRF_FAILED`                            |
| `POST /auth/logout`         | cookie + CSRF headers  | -                                                     | `204`, cookie cleared (idempotent)                                                               | `403 CSRF_FAILED`                                                                                     |
| `POST /auth/logout-all`     | bearer                 | -                                                     | `204`, every session revoked, all access tokens invalid                                          | `401`                                                                                                 |
| `GET /auth/sessions`        | bearer                 | -                                                     | `200 { sessions: [{ id, browser, os, deviceType, createdAt, lastUsedAt, expiresAt, current }] }` | `401`                                                                                                 |
| `DELETE /auth/sessions/:id` | bearer                 | -                                                     | `204` (own sessions only)                                                                        | `404` for unknown or other users' sessions                                                            |

Password rules: at least 10 characters, at least one letter and one number, at most 72 bytes.

CSRF headers for cookie endpoints: `Origin` must be one of `APP_ORIGIN`, and
`X-Requested-With: XMLHttpRequest`.

## Your account (`/api/v1/users/me`, bearer)

| Method & path                     | Body                                                                      | Success                                                                                        | Notes                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET /users/me`                   | -                                                                         | `200 { user }`                                                                                 |                                                                                          |
| `PATCH /users/me`                 | any of `{ name, phone, area }` (`phone`/`area` may be `null`)             | `200 { user }`                                                                                 | Email, role and status cannot be changed here                                            |
| `PUT /users/me/avatar`            | `multipart/form-data`, field `avatar` (JPEG/PNG/WebP, <= `MAX_UPLOAD_MB`) | `200 { user }` with a signed Cloudinary `avatarUrl`                                            | `413`, `415`, `429 QUOTA_EXCEEDED`, `503` if Cloudinary is not configured                |
| `DELETE /users/me/avatar`         | -                                                                         | `200 { user }`                                                                                 | Deletes the stored image                                                                 |
| `POST /users/me/password`         | `{ currentPassword, newPassword }`                                        | `200 AuthResponse` (new access token for this session)                                         | Signs out every other session; `400` with `details[0].path = "currentPassword"` if wrong |
| `POST /users/me/deactivate`       | `{ password, confirmation: "DEACTIVATE" }`                                | `204`, cookie cleared                                                                          | Ends every session; `409` for the last active administrator                              |
| `GET /users/me/security-activity` | query `cursor?`, `limit?` (1-50, default 20)                              | `200 { events: [{ id, at, action, severity, outcome, device, byAdministrator }], nextCursor }` | Your own security events only; no IP fingerprints, request ids or metadata               |

## Administration (`/api/v1/admin`, bearer, `ADMIN` or `SUPERADMIN`)

| Method & path                     | Body          | Success                                                         | Notes                                                                                                            |
| --------------------------------- | ------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `GET /admin/ping`                 | -             | `200 { ok: true, role }`                                        | Role-check example; `403` for other roles                                                                        |
| `POST /admin/users/:id/suspend`   | `{ reason }`  | `200 { user }`                                                  | Revokes every session. `409` for yourself or the last active admin; `403` when an `ADMIN` targets a `SUPERADMIN` |
| `POST /admin/users/:id/unsuspend` | -             | `200 { user }`                                                  | The user signs in again (old sessions stay revoked)                                                              |
| `GET /admin/audit-events`         | query (below) | `200 { events: AuditEvent[], nextCursor }`                      | Newest first. Pass `nextCursor` back as `cursor` for the next page                                               |
| `GET /admin/audit-events/:id`     | -             | `200 { event: AuditEvent }`                                     | `404` for unknown ids                                                                                            |
| `POST /admin/audit-events/verify` | -             | `200 { ok, checked, headSeq, brokenAtSeq, reason, verifiedAt }` | Recomputes every hash and link; records `audit.chain.verified` or `audit.chain.broken` (CRITICAL)                |

Every admin route records `authz.denied` when a non-admin calls it.

### Audit log query parameters

| Parameter                | Meaning                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| `user`                   | Email (case-insensitive) or user id; matches events the user performed or that affected them       |
| `action`                 | One action code, e.g. `auth.login.failure` (see `AUDIT_ACTIONS` in `packages/shared/src/audit.ts`) |
| `severity`               | `INFO`, `WARNING`, `HIGH` or `CRITICAL`; repeat the parameter for several                          |
| `entityType`, `entityId` | e.g. `session` and a session id                                                                    |
| `from`, `to`             | `YYYY-MM-DD` (UTC, inclusive) or ISO date-time                                                     |
| `cursor`                 | `nextCursor` from the previous page                                                                |
| `limit`                  | 1-100, default 25                                                                                  |

Unknown parameters are rejected with `400`.

### `AuditEvent`

```json
{
  "id": "6b0e6224cf13f79206eff8c1",
  "seq": 4,
  "at": "2026-12-01T05:57:31.006Z",
  "action": "auth.login.failure",
  "severity": "WARNING",
  "outcome": "failure",
  "actor": null,
  "actorRole": null,
  "subject": { "id": "6b0e61c9cf13f79206eff8af", "name": "Bob Kumar", "email": "bob@example.com" },
  "entityType": null,
  "entityId": null,
  "requestId": "d1459737-bb00-4e7f-9657-9622e229a438",
  "ipHash": "424880f031c2f0ffeb7020fd",
  "device": { "browser": "Safari", "os": "iOS", "deviceType": "mobile" },
  "metadata": { "reason": "wrong_password", "attempts": 2 },
  "hash": "986c595b...",
  "prevHash": "4a1f0c9e..."
}
```

`outcome` is `success`, `failure` (wrong input) or `denied` (blocked by a rule). `actor` is `null` for
signed-out callers and the CLI.
