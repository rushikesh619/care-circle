# CareCircle development and automated QA

This is a synthetic-only development environment. Never use real patient information or production
credentials in tests, Swagger, traces or screenshots.

## One-time setup

From `app/`, using Node 22.18.0+ and npm:

```powershell
npm ci
npm run setup:dev
npm run test:e2e:install
```

The tooling dependencies are isolated under `app/tooling` so the application lockfile and production
runtime dependencies remain unchanged. Both packages use committed npm-generated lockfiles.
`setup:dev` installs the exact tooling dependency graph using `npm ci`.

Keep the existing local `.env` with a synthetic Atlas database. The default API and web ports are
8080 and 5173. The browser test server uses a separate port, 5174.

## Development commands

| Command                 | Purpose                                          |
| ----------------------- | ------------------------------------------------ |
| `npm run dev:all`       | Vite, Nodemon API and Nodemon reconciliation     |
| `npm run dev:qa`        | All services plus automatic Node unit test watch |
| `npm run dev`           | Existing Vite-only command                       |
| `npm run dev:api`       | API auto-restart, with local Swagger enabled     |
| `npm run dev:worker`    | Reconciliation worker auto-restart               |
| `npm run test:watch`    | Re-run unit tests on source changes              |
| `npm run test:coverage` | Node experimental coverage report                |
| `npm run test:e2e`      | Headless desktop and mobile Chromium smoke tests |
| `npm run test:e2e:ui`   | Interactive Playwright UI and watch controls     |
| `npm run qa:api`        | Read-only live API and Swagger smoke checks      |
| `npm run validate`      | Existing strict contracts/lint/types/tests/build |
| `npm run qa`            | Strict validation followed by browser tests      |

Run only one combined development command at a time. Use Ctrl+C to stop the process group.
The worker changes synthetic records as part of existing reconciliation; the browser suite does not
use the worker or connect to the database. Playwright starts a separate Vite process and intercepts
all application API calls. Vite's QA mode disables the live API proxy, and service workers are
blocked in this mocked suite. It fails if its isolated port is already occupied.

## Swagger / OpenAPI

When the API starts via `npm run dev:api`, open <http://127.0.0.1:8080/api-docs>.
The JSON specification is at <http://127.0.0.1:8080/api-docs/openapi.json> and is served directly from
`contracts/openapi.json`. The same-origin Swagger UI assets are installed locally, not loaded from a
CDN. Authorization is not persisted, and the external validator is disabled. Use only a short-lived
synthetic bearer token in Authorize. Try it out can modify the synthetic database; the contract also
contains planned endpoints which may still return a failure.

Manual API startup can opt in with `SWAGGER_ENABLED=true`. The docs are not mounted by default and
are disabled when `NODE_ENV=production`. No additional MongoDB or AWS configuration is needed.
The existing server still binds to loopback.

## QA evidence and limits

The browser suite initially covers public authentication layout, registration/verification navigation,
MFA challenge and fixture navigation at desktop and mobile sizes, with mocked API responses.
The Node suite additionally checks the Swagger route and canonical contract. Run the live read-only
smoke check separately with the development API running; it checks liveness, rejection of an
unauthenticated request and Swagger assets. The GitHub quality workflow runs unit and strict checks
and a separate browser job, and uploads synthetic browser failure reports.

Mocked browser checks are not full authentication, MongoDB transaction, S3/ClamAV, offline or
security acceptance tests. These still require isolated synthetic integration infrastructure and
explicitly reviewed fixtures. Add regression tests to each feature increment before claiming
completion. Do not remove existing release gates.

## Full synthetic QA

See [QA_AUTOMATION.md](QA_AUTOMATION.md). Run npm run qa:full with local Docker and Node 22.18+ to execute the isolated API, database, browser, security and load suites and generate combined reports.
