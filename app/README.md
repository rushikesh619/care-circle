# CareCircle — synthetic staging foundation

This is an incremental implementation, **not production ready**. It uses MongoDB Atlas exclusively, binds the application server to loopback, and requires an explicit synthetic stage and a dedicated synthetic database. Do not enter real patient data. The existing prototype remains the reference for full UI behavior.

## Run locally with MongoDB Atlas

Requires Node 22+, npm and a MongoDB Atlas replica-set cluster. No local MongoDB server or mongosh replica-set setup is required.

1. At https://cloud.mongodb.com create a separate development project and replica-set cluster. An M0 Free cluster may be used for synthetic development; confirm transaction and index compatibility before relying on it.
2. Under Database Access, create a dedicated database user with readWrite only on carecircle_synthetic, restricted to the development cluster where possible. Do not use the Atlas account password or a production database user.
3. Under Network Access, add the public outbound IP of the computer running the API. Avoid 0.0.0.0/0. For a hosted API later, allowlist its egress IP or configure private networking.
4. Choose Connect > Drivers > Node.js. Copy the SRV connection string, replace the database username/password, and specify /carecircle_synthetic before the query parameters. Percent-encode reserved characters in credentials. Use only the common supported URI options in server/config.mjs.
5. Copy .env.example to .env, replace the URI placeholders, and generate a unique JWT secret using the command shown in .env.example. Keep .env out of Git, never use a VITE_ variable for credentials, and never expose the URI to the browser.

Example (placeholders only):

```dotenv
CARE_CIRCLE_STAGE=synthetic-atlas
MONGO_URI=mongodb+srv://YOUR_DB_USER:YOUR_ENCODED_PASSWORD@YOUR_CLUSTER.mongodb.net/carecircle_synthetic?retryWrites=true&w=majority
JWT_SECRET=YOUR_GENERATED_SECRET
PORT=8080
```

The server validates the Atlas hostname, fixed database name, URI options, TLS settings and replica-set session support before initializing indexes. Startup errors intentionally omit the connection string and credentials. The fixture command inserts synthetic rows only; it does not migrate or delete existing data. Use a new isolated development database and do not enter real patient information.

Then:
```sh
cd app
npm install
node --env-file=.env server/seed.mjs
node --env-file=.env server/index.mjs
```
In a second terminal run npm run dev, then open http://127.0.0.1:5173 and paste the generated short-lived synthetic token. To serve a compiled app from the API, run npm run build and use http://127.0.0.1:8080. Run npm test for reference and new rule tests. Never commit the token, secret or Atlas URI. Regenerate the test fixture/token when expired.

Implemented: scoped group/snapshot/roster/task reads, dose acknowledgment and checklist mutation with version checks, group transaction fence, idempotency, audit/outbox intent. No outbox delivery, worker, production identity verification, real notifications, vault, full offline queue, or deployment. Contract pagination, database validators, independent session revocation race tests and full response conformance remain incomplete. All unsupported API operations return a failure, never fabricated success. No production readiness claim.

Dependency installation, type-check, build, live Atlas integration and end-to-end browser verification have not been executed in the editing environment. Generate and review the lockfile before deployment work.

## Normal account flow (synthetic development)

Restart the API after pulling this update; it initializes the identity indexes in the existing Atlas database. No reset, reseed, new cluster or .env change is required. Visit http://127.0.0.1:5173 (use this exact origin, not localhost).

1. Register using a fictional name and test email such as alex@example.test, and a unique test password of at least 12 characters.
2. Issue a one-time verification code in a separate PowerShell terminal from app/:

```powershell
node --env-file=.env server/issue-verification.mjs alex@example.test
```

3. Enter the eight-digit code on Verify. This verifies a synthetic challenge, not ownership of a real email address. No SMTP or SMS is configured.
4. Select Set up authenticator and scan the QR code in your authenticator app. If scanning is unavailable, expand the manual setup key (time-based, 6 digits, 30 seconds). Confirm the current code. Do not share or screenshot the QR or key. The QR is generated locally in the browser; no third-party QR service is used. Existing confirmed enrollments are not re-exposed. The code cannot be reused for sign-in during the same time step.
5. Create a circle with fictional names and confirm the synthetic-only notice. If the admin MFA step is older than ten minutes, sign out and sign in with a fresh authenticator code.
6. Sign out and sign in with password and authenticator code. The UI uses a 15-minute in-memory access token and rotating HttpOnly SameSite=Strict refresh cookie, with a 30-day absolute session limit. The cookie is not Secure in this explicitly HTTP loopback-only staging build; HTTPS and Secure cookies are mandatory before production.

Existing fixture token entry remains available for testing the previously seeded caregiver workspace. Existing data is not deleted or migrated. Account recovery, email/phone delivery and proof, invite onboarding, Argon2id (this staging increment uses scrypt), breached-password screening, MFA recovery/step-up flows, comprehensive auditing, durable offline and production hardening remain open. No real identity or patient data. Configuration and identity tests can be run with npm test; live Atlas/browser auth regression tests remain required.
