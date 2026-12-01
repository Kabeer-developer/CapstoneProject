# MediCycle AI

Track household and organization medicines, prevent waste with expiry management, and safely
redistribute eligible unexpired medicines. Built as a MERN monorepo (MongoDB, Express, React,
Node.js) delivered as an installable web app (PWA), designed to run entirely on free tiers.

The full build plan lives in [guide.txt](./guide.txt). Progress and evidence are tracked in
[docs/traceability.md](./docs/traceability.md).

## Repository layout

```
apps/backend     Express 5 API (TypeScript, Mongoose, Zod, pino)
apps/web         React + Vite PWA (TanStack Query, React Router, Tailwind CSS)
packages/shared  Zod schemas, error codes and types shared by backend and web
docs/            API reference, traceability record
scripts/         Developer scripts (local MongoDB without Docker)
docker-compose.yml  Local MongoDB 8 single-node replica set (rs0)
```

## Prerequisites

- Node.js 22.12+ (CI uses Node 24 LTS) and npm 10+
- Docker Desktop (for local MongoDB) - or use `npm run db:local` without Docker

## Getting started

```bash
npm install
# create a root .env file (see "Configuration" below) - at minimum the two JWT secrets
npm run db:up        # MongoDB replica set in Docker, waits until healthy
npm run dev          # shared (watch) + API on :4000 + web on :5173
```

Open http://localhost:5173 and go to **System status** (`/debug`) to see live API and database
health. The Vite dev server proxies `/api` and `/health` to the API, so the browser talks to a
single origin.

No Docker? Run `npm run db:local` in a separate terminal. It starts a persistent single-node
replica set on port 27017 (data in `.data/mongo`) using the mongodb-memory-server binary.

## Scripts (run from the repo root)

| Script                                          | What it does                                                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run dev`                                   | Builds `packages/shared`, then runs shared (watch), API (tsx watch) and web (Vite) together         |
| `npm run dev:api` / `npm run dev:web`           | Run one side only                                                                                   |
| `npm run build`                                 | Builds shared, backend (`apps/backend/dist`) and web (`apps/web/dist`)                              |
| `npm start`                                     | Starts the built API; with `NODE_ENV=production` it also serves the web app (single origin)         |
| `npm run typecheck`                             | Strict TypeScript checks for every workspace                                                        |
| `npm run lint` / `npm run lint:fix`             | ESLint (zero warnings allowed)                                                                      |
| `npm run format` / `npm run format:check`       | Prettier                                                                                            |
| `npm test`                                      | Vitest for shared, backend (Supertest + real MongoDB via mongodb-memory-server) and web (RTL + MSW) |
| `npm run verify`                                | All quality gates: format, lint, typecheck, test, build                                             |
| `npm run db:up` / `npm run db:down`             | Start/stop the Docker MongoDB replica set                                                           |
| `npm run db:local`                              | Docker-free local MongoDB replica set                                                               |
| `npm run generate-pwa-assets -w @medicycle/web` | Regenerates PWA icons from `apps/web/public/favicon.svg`                                            |

## Configuration

The API reads environment variables (and, for local development, a root `.env` file; real
environment variables take precedence). Configuration is validated at startup with Zod; the
process exits with a list of problems (variable names only, never values) if anything is invalid.
Secrets that are short, identical, or look like placeholders (`change-me`, `your-secret`, ...) are
rejected.

Create `.env` in the repo root (and keep a committed `.env.example` with the same keys and empty
secrets):

```dotenv
# --- Backend ---
NODE_ENV=development
PORT=4000
APP_ORIGIN=http://localhost:5173
MONGODB_URI=mongodb://localhost:27017/medicycle?replicaSet=rs0
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
LOG_LEVEL=info
JSON_BODY_LIMIT=100kb
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX=300
TRUST_PROXY=0
# SERVE_WEB=false
# WEB_DIST_DIR=apps/web/dist
SHUTDOWN_TIMEOUT_MS=10000

# --- Authentication (Module 1) ---
ACCESS_TOKEN_TTL=15m
REFRESH_TOKEN_TTL=30d
REFRESH_REUSE_GRACE_SECONDS=20
# COOKIE_SECURE=true
BCRYPT_ROUNDS=12
LOGIN_MAX_ATTEMPTS=5
LOCKOUT_MINUTES=15
AUTH_RATE_LIMIT_WINDOW_MS=900000
AUTH_RATE_LIMIT_MAX=20

# --- Cloudinary (free plan, optional until you want photo uploads) ---
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
CLOUDINARY_FOLDER=medicycle/dev
MAX_UPLOAD_MB=2
UPLOAD_USER_DAILY_LIMIT=30

# --- Audit log (Module 2) ---
# Required in production. Every process that writes audit events (API, seed script) must use the same value.
AUDIT_HMAC_SECRET=

# --- Web (Vite) ---
VITE_API_URL=/api/v1
VITE_ENABLE_DEBUG=false
DEV_API_PROXY_TARGET=http://localhost:4000
```

Generate each secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

| Variable                                             | Required   | Default                                   | Description                                                                                                                                                                                                                                                    |
| ---------------------------------------------------- | ---------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                           | no         | `development`                             | `development`, `test` or `production`                                                                                                                                                                                                                          |
| `PORT`                                               | no         | `4000`                                    | HTTP port                                                                                                                                                                                                                                                      |
| `APP_ORIGIN`                                         | yes        | -                                         | Comma-separated browser origins allowed by CORS. Must be `https` in production (localhost excepted)                                                                                                                                                            |
| `MONGODB_URI`                                        | yes        | -                                         | `mongodb://` or `mongodb+srv://` URI. Local: Docker replica set; production: MongoDB Atlas M0 (free)                                                                                                                                                           |
| `JWT_ACCESS_SECRET`                                  | yes        | -                                         | >= 32 random characters; signs access tokens (HS256)                                                                                                                                                                                                           |
| `JWT_REFRESH_SECRET`                                 | yes        | -                                         | >= 32 random characters, different from the access secret; HMAC key for stored refresh-token hashes                                                                                                                                                            |
| `LOG_LEVEL`                                          | no         | `info`                                    | pino level (`silent` disables logs)                                                                                                                                                                                                                            |
| `JSON_BODY_LIMIT`                                    | no         | `100kb`                                   | Max JSON body size (`413 PAYLOAD_TOO_LARGE` above it)                                                                                                                                                                                                          |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX`            | no         | `900000` / `300`                          | Global API rate limit per client IP (health checks excluded)                                                                                                                                                                                                   |
| `TRUST_PROXY`                                        | no         | `0`                                       | Number of reverse proxies in front of the API (Render: `1`)                                                                                                                                                                                                    |
| `SERVE_WEB`                                          | no         | `true` in production                      | Serve `apps/web/dist` from Express with SPA fallback                                                                                                                                                                                                           |
| `WEB_DIST_DIR`                                       | no         | `apps/web/dist`                           | Location of the built web app                                                                                                                                                                                                                                  |
| `SHUTDOWN_TIMEOUT_MS`                                | no         | `10000`                                   | Grace period for in-flight requests on SIGTERM/SIGINT                                                                                                                                                                                                          |
| `ACCESS_TOKEN_TTL`                                   | no         | `15m`                                     | Access token lifetime (`900`, `15m`, `12h`, `30d`); must be shorter than the refresh lifetime                                                                                                                                                                  |
| `REFRESH_TOKEN_TTL`                                  | no         | `30d`                                     | Refresh-session lifetime; extended on each use                                                                                                                                                                                                                 |
| `REFRESH_REUSE_GRACE_SECONDS`                        | no         | `20`                                      | How long the just-rotated refresh token is still accepted (multi-tab races) before counting as reuse                                                                                                                                                           |
| `COOKIE_SECURE`                                      | no         | `true` in production                      | Adds `Secure` to the refresh cookie                                                                                                                                                                                                                            |
| `BCRYPT_ROUNDS`                                      | no         | `12`                                      | Password hashing cost                                                                                                                                                                                                                                          |
| `LOGIN_MAX_ATTEMPTS` / `LOCKOUT_MINUTES`             | no         | `5` / `15`                                | Failed sign-ins before a temporary lock, and the lock length                                                                                                                                                                                                   |
| `AUTH_RATE_LIMIT_WINDOW_MS` / `_MAX`                 | no         | `900000` / `20`                           | Per-IP limit for sign-in, sign-up and password endpoints (refresh allows 5x)                                                                                                                                                                                   |
| `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` | no         | -                                         | Cloudinary free-plan credentials. All three or none; without them photo uploads return a clear 503                                                                                                                                                             |
| `CLOUDINARY_FOLDER`                                  | no         | `medicycle/dev`                           | Folder prefix per environment (`medicycle/staging`, `medicycle/prod`)                                                                                                                                                                                          |
| `MAX_UPLOAD_MB`                                      | no         | `2`                                       | Largest accepted upload (the browser compresses photos to about 1 MB first)                                                                                                                                                                                    |
| `UPLOAD_USER_DAILY_LIMIT`                            | no         | `30`                                      | Uploads per user per UTC day (free-tier guardrail)                                                                                                                                                                                                             |
| `AUDIT_HMAC_SECRET`                                  | production | dev key derived from `JWT_REFRESH_SECRET` | >= 32 random characters. Keys the audit hash chain and the IP/email fingerprints. Kept separate from JWT secrets so those can be rotated without breaking verification. Never change it once events exist, and give the API and the seed script the same value |
| `ENV_FILE`                                           | no         | repo-root `.env`                          | Alternative env file path for local runs                                                                                                                                                                                                                       |
| `VITE_API_URL`                                       | no         | `/api/v1`                                 | API base URL used by the browser                                                                                                                                                                                                                               |
| `VITE_ENABLE_DEBUG`                                  | no         | `false`                                   | Expose `/debug` in production builds (always on in dev)                                                                                                                                                                                                        |
| `DEV_API_PROXY_TARGET`                               | no         | `http://localhost:4000`                   | Where the Vite dev/preview server proxies `/api` and `/health`                                                                                                                                                                                                 |

## Production build (single origin)

```bash
npm run build
NODE_ENV=production APP_ORIGIN=http://localhost:4000 npm start   # plus MONGODB_URI and JWT secrets
```

Express serves the API under `/api/v1`, health checks under `/health`, and the built PWA for every
other route (hashed assets cached for a year, `index.html` and `sw.js` never cached).

## Backend foundations (Module 0)

- Helmet security headers with a strict CSP (images allowed from `res.cloudinary.com`),
  CORS allow-list with credentials, JSON body limit, request IDs (`X-Request-Id`, reused from a
  proxy when well-formed), pino structured logs with redaction (auth headers, cookies, passwords,
  tokens, secrets, coordinates), global API rate limit, `Cache-Control: no-store` on API responses.
- Every error uses the envelope `{ error: { code, message, details?, requestId } }`; internal
  error details never reach clients. See [docs/api.md](./docs/api.md).
- NoSQL-injection defenses: bodies/queries with `$`-prefixed or dotted keys are rejected, Zod
  validation helper (`validate()`), and Mongoose `sanitizeFilter`.
- MongoDB connection with exponential-backoff retry; the server starts immediately so liveness
  works while readiness reports `503` until the database is reachable; graceful shutdown on
  SIGTERM/SIGINT.

## Web foundations (Module 0)

- Vite + React 19 + TypeScript strict, React Router, TanStack Query (retries only transient
  errors), Axios client that maps every failure to a typed `ApiError` (`code`, `message`,
  `details`, `requestId`).
- Tailwind CSS design tokens (WCAG AA contrast), shared components: `Button`, `TextField`, `Card`,
  `Page`, `LoadingState`, `EmptyState`, `ErrorState`, `Banner`, `Modal`, `Toast`.
- Global error boundary, route error page, skip link, not-found page.
- PWA: web app manifest, generated icons, Workbox service worker precaching the app shell,
  update prompt and install prompt.

## Accounts and sign-in (Module 1)

- **Tokens:** a 15-minute HS256 access token lives only in memory (never in localStorage or
  sessionStorage). A rotating refresh token is stored as an `httpOnly`, `SameSite=Strict` cookie
  scoped to `/api/v1/auth` (`Secure` in production); the database keeps only its HMAC.
- **Refresh rotation and theft detection:** every refresh issues a new token. Replaying an older
  token revokes the whole session family. The token rotated moments ago is still accepted for
  `REFRESH_REUSE_GRACE_SECONDS` so two tabs refreshing together are not signed out.
- **CSRF:** the cookie endpoints (`/auth/refresh`, `/auth/logout`) also require an allow-listed
  `Origin` and `X-Requested-With: XMLHttpRequest`.
- **Every request re-checks** account status, token version (bumped by password change, logout-all,
  suspension and deactivation) and the session; the role always comes from the database.
- **Brute force:** per-IP limits on sign-in/sign-up/password endpoints, and an account lock after
  `LOGIN_MAX_ATTEMPTS` wrong passwords (`423`, with `Retry-After`). Unknown emails take the same
  time and return the same error as wrong passwords.
- **Roles:** registration always creates an active `USER`; unknown fields such as `role` are
  rejected. The first `SUPERADMIN` is created from the command line:

  ```bash
  SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_NAME="Your Name" SEED_ADMIN_PASSWORD="..." \
    npm run seed:superadmin -w @medicycle/backend      # production build: seed:superadmin:prod
  ```

  An existing account with that email is promoted instead (its password is unchanged).

- **Admin safety:** admins can suspend/unsuspend users; nobody can suspend themselves, only a
  `SUPERADMIN` can act on another `SUPERADMIN`, and the last active administrator can be neither
  suspended nor deactivated. These checks run in a MongoDB transaction guarded by a lock document,
  so two admins cannot suspend each other at the same moment.
- **Profile photos:** uploaded to Cloudinary (free plan) as private `authenticated` assets with a
  random id, delivered through signed URLs with one pre-generated 256x256 WebP variant (enable
  "strict transformations" in the Cloudinary console). The browser compresses photos first; the
  server checks the real file signature (JPEG/PNG/WebP), size and a per-user daily quota, and
  deletes the previous photo.
- **Web app:** sign-in, sign-up, password help, profile and photo, change password, active
  sessions (sign out a device or everywhere), deactivate account and settings. Session is restored
  on page load from the cookie; refreshes are shared between requests and serialized across tabs
  (Web Locks API); signing out in one tab signs out every tab (BroadcastChannel); suspension,
  deactivation or an ended session move the user to sign-in with the reason.

## Audit and security telemetry (Module 2)

- **What is recorded:** sign-up, sign-in success and failure, lockouts, attempts while locked or
  suspended, refresh-token reuse (CRITICAL), sign-out, sign-out everywhere, device sign-out,
  password changes, deactivation, CSRF failures, admin suspend/unsuspend (including refused
  attempts), role denials, attempts to act on another user's data, SUPERADMIN seeding and
  integrity checks. Severities: INFO, WARNING, HIGH, CRITICAL.
- **Privacy:** events store user ids, coarse device info (browser/OS) and the request ID. IP
  addresses and unknown emails are stored only as keyed fingerprints. Metadata is redacted
  (password/token/secret/cookie keys and JWT-looking values) and capped at 2 KB per event.
- **Tamper evidence:** each event carries `seq`, the previous event's hash and an HMAC-SHA256 of
  its own content keyed with `AUDIT_HMAC_SECRET`. Writers race on a unique `seq` and retry, so the
  chain stays linear under concurrency. The ODM refuses updates and deletes. Editing, deleting or
  forging an event directly in MongoDB is detected by **Verify integrity** (`POST
/api/v1/admin/audit-events/verify`). Without the secret, an attacker with database access cannot
  recompute valid hashes. Limitation: removing the newest events leaves a valid but shorter chain;
  compare the head sequence number with an earlier verification to catch that.
- **Failure handling:** writing an audit event never fails the user's request; failures are
  logged as errors (`failed to write audit event`).
- **Who sees what:** administrators use **Audit log** (`/admin/audit`, side navigation or
  Settings > Administration) to filter by user email, action, severity and UTC date range, scroll
  through results, open an event and verify integrity. Every user sees their own **Security
  activity** (`/settings/security`) without IP fingerprints, request ids or metadata.
- **Retention and storage budget (Atlas M0, 512 MB):** a typical event is about 0.5-1 KB, so
  500k events fit in roughly 250-500 MB alongside other data. Policy: keep 400 days. Automatic
  pruning arrives with the job runner (Module 6); verification already treats the oldest
  remaining event as the start of the chain, so pruning from the oldest end keeps it valid.

## Continuous integration

[.github/workflows/ci.yml](./.github/workflows/ci.yml) runs format check, lint, typecheck, tests
and build on every push/PR, then starts the built server against the Docker MongoDB replica set
and smoke-tests health, API, SPA fallback and the PWA manifest.
