# CareCircle — synthetic staging foundation

This is an incremental implementation, **not production ready**. It uses MongoDB Atlas exclusively, binds the application server to loopback, and requires an explicit synthetic stage and a dedicated synthetic database. Do not enter real patient data. The existing prototype remains the reference for full UI behavior.

## Run locally with MongoDB Atlas

Requires Node 22.18.0+, npm and a MongoDB Atlas replica-set cluster. No local MongoDB server or mongosh replica-set setup is required.

1. At https://cloud.mongodb.com create a separate development project and replica-set cluster. An M0 Free cluster may be used for synthetic development; confirm transaction and index compatibility before relying on it.
2. Under Database Access, create a dedicated database user with readWrite only on carecircle_synthetic, restricted to the development cluster where possible. Do not use the Atlas account password or a production database user.
3. Under Network Access, add the public outbound IP of the computer running the API. Avoid 0.0.0.0/0. For a hosted API later, allowlist its egress IP or configure private networking.
4. Choose Connect > Drivers > Node.js. Copy the SRV connection string, replace the database username/password, and specify /carecircle_synthetic before the query parameters. Percent-encode reserved characters in credentials. Use only the common supported URI options in server/config.mjs.
5. Copy .env.example to .env, replace the URI placeholders, and generate a unique JWT secret using the command shown in .env.example. Keep .env out of Git, never use a VITE\_ variable for credentials, and never expose the URI to the browser.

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

3. Enter the six-digit code on Verify. This verifies a synthetic challenge, not ownership of a real email address. No SMTP or SMS is configured.
4. Choose Start a new care circle, then "I already use an authenticator app" (or "I’m new to this, show me how" for the four guided steps) and scan the QR code in your authenticator app. If scanning is unavailable, expand the manual setup key (time-based, 6 digits, 30 seconds). Confirm the current code. Do not share or screenshot the QR or key. The QR is generated locally in the browser; no third-party QR service is used. Existing confirmed enrollments are not re-exposed. The code cannot be reused for sign-in during the same time step.
5. Create a circle with fictional names and confirm the synthetic-only notice. If the admin MFA step is older than ten minutes, sign out and sign in with a fresh authenticator code.
6. Sign out and sign in with password and authenticator code. The UI uses a 15-minute in-memory access token and rotating HttpOnly SameSite=Strict refresh cookie, with a 30-day absolute session limit. The cookie is not Secure in this explicitly HTTP loopback-only staging build; HTTPS and Secure cookies are mandatory before production.

Existing fixture token entry remains available for testing the previously seeded caregiver workspace. Existing data is not deleted or migrated. Account recovery, email/phone delivery and proof, invite onboarding, Argon2id (this staging increment uses scrypt), breached-password screening, MFA recovery/step-up flows, comprehensive auditing, durable offline and production hardening remain open. No real identity or patient data. Configuration and identity tests can be run with npm test; live Atlas/browser auth regression tests remain required.

## Group and team management increment (synthetic only)

Pull the branch and restart the API/frontend. No database reset, seed or .env changes. New indexes are initialized on startup. Use a test admin account with MFA confirmed within the last ten minutes for sensitive membership changes; sign out and sign in with a fresh authenticator code when prompted.

- Overview: expand Edit recipient and emergency contacts. The UI supports circle/recipient name, blood group, fictional hospital and contact replacement. Use reserved fictional numbers +12025550100–+12025550199, or labeled public emergency short codes 112/108/102; no actual patient data or real personal telephone numbers.
- Team: create a single-use invitation for a registered/verified @example.test identity, or a 2–10-use invitation requiring admin approval. Tokens are shown once, expire in 72 hours, and are stored as hashes only. Copy privately. An uncertain creation response cannot recover the token: refresh the list, revoke the lost invitation and create a new one.
- Recipient account: register and verify separately, use Join care circle before group creation or from the header. A bound invite grants membership directly; a multi-use invite requires admin approval in Team. Refresh care circles after approval.
- Team: change roles/relationships, remove, promote an MFA-enrolled family member to admin, or leave. At least one admin must remain. Promotion retains existing admin; another admin may downgrade/remove the previous one. Removal or recipient-role assignment releases open tasks, preserves history and records notification/outbox intent. No live push/socket delivery yet.

The API also supports group profile fields not yet exposed in the UI. Invitation/admin lists use signed cursor pagination; general group/member pagination, secure offline storage, full notification inbox, recovery, and production contact verification remain pending. The admin pending-approval DTO now includes name, verified synthetic email and account ID; confirm the requesting identity before approval. No new live Atlas or browser regression tests executed by the editor. Existing user-reported manual MFA success is not a production acceptance result.

## Group UX fixes

Use Generate new code on a pending, unexpired invite when the original is lost. Replacement invalidates the prior secret but preserves uses, expiry and pending approvals. The new secret is shown only in the current UI, never stored in plaintext. Pending join requests show applicant name, verified synthetic email and account ID only to admins. Sensitive actions prompt for a fresh authenticator code without signing out; expired sessions attempt one same-session refresh, otherwise return to sign-in when invalid/revoked. Focus/poll detects lost group access and reloads the remaining authorized circles. Sidebar navigation closes join/create forms when a circle is selected. Success/error feedback is presented as floating accessible toasts. Existing database and env settings unchanged. Restart API/frontend after pulling. Test live in two separate browser profiles; see QA document.

### Authentication screen layout

Login, registration, verification, fixture entry and session-restoration screens use a separate public layout. Workspace navigation and recipient selection are not mounted until authentication succeeds and session restoration finishes. Sign-out or session invalidation returns to the public layout. Fixture tokens are validated by the server before opening the workspace. No configuration or database change.

### Onboarding, SOS and invite retrieval update

Verified members without MFA may sign in with email/password; enrolled users are prompted for a TOTP code only after password validation. First-time members without a circle see Join/Create options without workspace sidebar. Create requires MFA; invited non-admin roles do not. Account security allows later enrollment. In Overview expand Edit recipient and emergency contacts to set allergies/conditions as unknown, none known, or list. Save contacts and use Confirm test contact; timestamp records a fictional member attestation, not external phone verification. Editing contact name/category/phone resets confirmation. Invite creator can Show code/Copy code in the matching pending row after recent MFA; encrypted copies are retained for new/rotated invites, never returned in lists. Legacy hash-only invite remains valid but cannot be recovered; replace only when needed. Existing shared code still works until expiry/revocation/exhaustion. No duplicate code display. Bundled transparent emblem from assets/logo-concepts is used as staging logo and favicon. Existing Atlas and JWT secret remain required; changing JWT secret invalidates recovery of encrypted codes. No new environment variable or dependency.

For active legacy invites, if a recipient still has the original code, choose Save existing code and enter it privately. The server verifies its hash before encrypting; shared codes continue working unchanged. Rotate only when the code is truly lost or exposed. Do not share real invitation tokens in screenshots or chat.

## Care workflow increment

Handovers now supports group-scoped create/edit, assignment/reassignment, accept/decline, checklist, notes, completion with explicit missing-document/incomplete-checklist reasons, cancellation, admin outcome correction and paginated historical records. Vault-linked evidence is blocked until real vault service exists. Medications supports recording fictional regimens, fixed local times/UTC intervals/PRN, edit/stop with schedule revisions, 48h future generation, date-filtered dose history, claim/release, taken/skipped, correction and PRN warning acknowledgment. No dosing advice. Timeline includes source-filtered task/regimen events, emergency coordination notes and A/F audit view. To keep future slots generated and mark unconfirmed doses MISSED, run in a third terminal from app/: `npm run worker` (local Mongo-backed reconciliation every minute, no Redis or push). `npm run reconcile` runs one pass. Existing Atlas settings and data preserved; new indexes created on API/worker startup. No new package dependencies. Browser/Atlas tests and build not executed by editor. Worker does not provide SLA/reminder delivery, real-time or guaranteed clinical monitoring. Vault, Redis/BullMQ, Socket.IO and durable offline still pending.

Notification inbox is now available in the sidebar for authorized assignment events and unconfirmed-dose alerts. Mark as read is versioned and ownership checked; revoked groups and inaccessible sources are filtered. No external push delivery or device registration. Local worker does not yet implement SLA/reminder/overdue notification jobs.

### Timeline and short-viewport navigation

Timeline restores the prototype's Care timeline and separate Audit trail panels (the Audit trail panel was removed from the app in UI/UX step 18; the server still records it). Event cards include authorized source title, actor, date/time and relevant historical details from task outcomes or medication revisions. Legacy records without sufficient history explicitly show partial details; no current regimen is substituted. Filter by activity type. Desktop sidebar scrolls independently at reduced viewport height; mobile navigation remains wrapped and scrollable. Restart API and frontend; no dependency or database reset required.

## Document vault staging increment

Optional private versioned S3 + loopback ClamAV, see [VAULT_SETUP.md](VAULT_SETUP.md) for bucket/CORS/IAM/scanner/env setup. Existing Atlas-only workflows continue with VAULT_ENABLED unset/false. Run npm install for AWS SDK dependencies. Upload, search/filter, role sharing, authorized download, archive/restore, accessible document count and timeline implemented; handovers support prerequisite selection and current-assignment evidence upload/receipt IDs; medication editor supports prescription links. Safe preview and hardened format parsing not implemented. Retention cleanup disabled by default; existing worker can run it after reviewed setup. No real records. Five isolated helper tests pass; full build and live S3/ClamAV/Atlas tests not executed.

## Engineering quality checks

The active app uses ES2024, ESLint flat config, strict TypeScript, Prettier, React Hooks/accessibility rules and Husky/lint-staged. See [CODING_STANDARDS.md](../CODING_STANDARDS.md). Use `npm ci` with the committed lockfile, then `npm run check:syntax`, `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`; `npm run validate` runs the strict checks in order. GitHub Actions verified the contract types, zero ESLint errors, strict frontend and server TypeScript, Prettier, 60 tests and Vite build. Use Node 22.18.0 or newer for native erasable server TypeScript. Existing `.mjs` commands still work. All 24 original server implementation modules are migrated to strict TypeScript; `.mjs` compatibility entry points remain. See the quality workflow for current results. No new database configuration or migration is required. Live Atlas/S3/ClamAV and browser regression tests remain pending.

## Developer tooling and QA

See [DEVELOPMENT.md](DEVELOPMENT.md) for Swagger, Nodemon, concurrent development processes,
unit-test watch, coverage, Playwright browser checks and the live read-only API smoke check.

## Handover alert increment (synthetic staging)

The reconciliation worker now creates in-app SLA, 24-hour and two-hour handover reminders, and overdue alerts. SLA goes to current admins and the eligible creator; reminders go to the accepted assignee; overdue goes to admins, eligible creator and current assignee. Receipts, notifications, audit and outbox intent are committed under the same group transaction fence. The SLA and reminder keys include assignment and schedule revisions; overdue uses schedule revision only. Obsolete or terminal alerts are omitted from the inbox. New acceptance/rescheduling records the reminder eligibility time; legacy accepted records without this field do not backfill reminders. After downtime only the most recent eligible pre-task reminder is issued. No external push, real-time delivery or guaranteed notification timing. The worker must be running. No new environment settings or destructive migration. Live Atlas transaction and worker integration acceptance remain pending.

## Medication reminders and synthetic password recovery

The local worker creates a generic inbox reminder for active scheduled doses from the scheduled instant until the 45-minute unconfirmed deadline. It checks the current regimen revision and group membership, records the reminder in the same transaction as the inbox/audit/outbox intent, and never marks the dose taken. SENT means inbox creation only in staging, not external delivery. Obsolete reminders are hidden at read time. Missed alerts retain their separate deadline and manager-only audience. The reminder audience is all current care-circle roles; no push or clinical instruction is sent.

Forgot test password uses the existing password-reset API contract. Request is generic and rate-limited; no email is sent. The local operator may issue a short-lived code for a verified synthetic account with `node --env-file=.env server/issue-verification.mjs qa@example.test --reset`. Confirm consumes the purpose-bound code once, changes the password, revokes sessions and refresh tokens and retains confirmed MFA. Never share codes or real credentials. Real contact proof, MFA recovery, live transaction tests and production acceptance remain pending.

Privacy request intake is available from Account security and first-circle onboarding. The existing three privacy endpoints validate the contract, require current sessions, bind reads to the requesting account, support signed cursor pagination and deduplicate creation by request key. Requests optionally reference a currently authorized circle. Intake is not fulfillment: all new requests are PENDING, and no user API automatically erases/exports data, approves withdrawal or changes access. Staff review and approved retention/withdrawal procedures remain pending.

## Bounded raster preview (synthetic staging)

Active authorized PNG and baseline/progressive JPEG documents can be previewed in the vault using the existing authenticated content gateway. The browser checks MIME, byte length, header dimensions, and a 16-megapixel limit before decoding, then draws a reduced-size image to a canvas. No raw PDF, HTML, iframe, object URL or persistent browser cache is used by the preview. Closing, refreshing, switching circles or losing access removes the rendered preview; a previously authorized view cannot be remotely recalled. WebP and PDF remain download-only. This is not a full hardened file parser, isolated PDF renderer or clinical viewer; live revocation and storage integration tests remain required.

## MongoDB outbox refresh publisher (synthetic staging)

The existing reconciliation worker now processes bounded pending outbox batches every two seconds in watch mode. For supported source types, it resolves current group/consent and membership under the group fence, checks current source visibility, atomically materializes an opaque per-user/group refresh revision, and marks the event PUBLISHED. There is no external side effect in the transaction. Retry failures are backed off and eventually marked FAILED; unsupported or unavailable sources record a no-delivery outcome. A new authenticated GET /groups/{groupId}/sync-status endpoint returns only the requesting member's revision and membershipVersion, not event content. The client polls every five seconds while online and idle and refetches the authorized group list/snapshot on a changed revision. The existing 30-second/focus/reconnect fallback remains, including for former source viewers, unsupported notification events and missed signals. This is a staging polling transport, not Socket.IO, event replay, push delivery or Redis/BullMQ. Live competing-worker, revocation, backlog and retry tests remain outstanding. No additional environment variables or dependencies.

See [QA_AUTOMATION.md](QA_AUTOMATION.md) for the full isolated automated testing command and evidence reports.

## Pilot email verification (optional)

Without `EMAIL_PROVIDER`, verification and reset codes come from the operator CLI above. To let
invited pilot users verify themselves by email on the hosted pilot:

1. Create a free account with [Resend](https://resend.com) (100 emails/day, needs a sending
   domain you control) or [Brevo](https://www.brevo.com) (300 emails/day, can use a verified
   single sender). Verify the sender address or domain and create an API key.
2. In the Render dashboard set `EMAIL_PROVIDER` (`resend` or `brevo`), `EMAIL_API_KEY`,
   `EMAIL_FROM` (the verified sender) and `CARE_CIRCLE_PILOT_EMAILS` (comma-separated invited
   addresses or `@domain` entries). Optionally set `EMAIL_FROM_NAME` and `EMAIL_DAILY_LIMIT`
   (default 80, kept below the provider's free daily quota).
3. Redeploy. The startup log shows a line with `"event":"startup","step":"identity_challenges","channel":"resend"` (or `brevo`).
   Delivery failures are logged as `Email delivery: ...` without addresses or codes.

Verification needs the emailed code and the password from the latest registration. Registering
again with the same unverified address replaces the pending password, sends a fresh code and
invalidates the old one. Invited addresses are account identifiers only: care-circle content must stay synthetic.

## Email notifications and the scheduled reconcile job (optional)

The free Render service has no background worker, so reminders, missed-dose and handover alerts
are created by the **Pilot reconcile** GitHub Actions workflow (`.github/workflows/pilot-reconcile.yml`,
scheduled every 10 minutes, but in practice GitHub starts it only every 3 to 10 hours) and, on time,
by an external scheduler (next section). The same pass emails users who opted in under
**Account security → Email notifications**: at most one digest per user per pass, only for
notifications still visible in their inbox, naming the kind of event but no people or health
details. Pending items older than 3 hours are not emailed. Notification email may use at most
three quarters of `EMAIL_DAILY_LIMIT`; the rest stays available for verification and reset codes.

Setup, once, in GitHub → Settings → Environments → `pilot`:

1. Secrets: `MONGO_URI` (the same Atlas URI as Render), `EMAIL_API_KEY` and
   `CARE_CIRCLE_PILOT_EMAILS` (same values as Render).
2. Variables: `EMAIL_PROVIDER`, `EMAIL_FROM`, `CARE_CIRCLE_PUBLIC_ORIGIN` (for the link in emails,
   e.g. `https://care-circle-pilot.onrender.com`) and optionally `EMAIL_FROM_NAME`,
   `EMAIL_DAILY_LIMIT`. Leave `EMAIL_PROVIDER` empty to run reconciliation without email.
3. Atlas → Network Access must allow GitHub-hosted runners (they have no fixed IP; the pilot
   already needs `0.0.0.0/0` for Render's free tier).
4. Actions → Pilot reconcile → Run workflow once to check the log: it ends with
   a `"job":"notification_email"` line with its counts (`sent`, `skipped`, ...) and a
   `"job":"reconcile","outcome":"complete"` line.

GitHub runs schedules only from the default branch, may delay or skip them under load, and
disables them after 60 days without repository activity. `npm run worker` locally performs the
same pass every minute.

## On-time reminders: external scheduler

A dose reminder is created only within 45 minutes of the dose time, so passes must run often. Set
this up once; without it most dose reminders are never created.

1. Deploy on Render. The log shows `"event":"startup","step":"reconcile_trigger","outcome":"open"`
   (the trigger is `GET /internal/reconcile`).
   No environment variable is needed; the link exists whenever `CARE_CIRCLE_PUBLIC_ORIGIN` is set.
2. In a scheduler such as cron-job.org, create a job every 5 minutes for
   `https://care-circle-pilot.onrender.com/internal/reconcile` (method GET, no header or token).
3. Run it once: it answers 200 with `{"status":"started","lastPass":null}`, and the Render log
   ends with `"job":"reconcile","outcome":"complete"`. Later calls report the previous result in `lastPass`.
   `recent` means a pass started less than 4 minutes ago; `running` means one is in progress.

The link is open on purpose, so no credential can expire. It reads no input, returns no care data
and starts at most one pass every 4 minutes however often it is called.
Calls every 5 minutes also keep the free service awake, which uses about 744 of
Render's 750 free hours a month, so run no other free service in that workspace. The first call
after a sleep or deploy can time out while the service starts; the next one succeeds. The GitHub
workflow stays on as a backup, and passes that overlap are safe.

## Place search (optional)

The place picker's suggestions come from Google's Places API (New), asked by this server.
Without the key below, search is off: `GET /groups/{groupId}/place-search/status` says
`{"enabled":false}` and places are typed as text.

1. In Google Cloud, create a second key for the server: application restriction None (it never
   reaches a browser), API restriction Places API (New) only. Set a daily quota and a budget
   alert on the project.
2. Set it as `GOOGLE_MAPS_SERVER_KEY` (a secret, like `JWT_SECRET`) and deploy. The log shows
   `"event":"startup","step":"place_search","outcome":"on"`.
3. `GOOGLE_MAPS_BROWSER_KEY` is the other key: limited to this site's address, Maps JavaScript
   API only. It is for the picker's map, which this server serves at `/place-frame` for a
   closed-off frame. With it the log shows `"step":"place_map","outcome":"on"`, the status
   request says `"map":true`, and the app's own policy allows frames of its own pages
   (`frame-src 'self'`); without it no frame is allowed and the picker works without a map.

Each person may make 40 searches a minute and 500 a day (`server/places.mts`); the counts are
kept in memory and start again when the server restarts. A failed call to Google is logged as
`"event":"place_search"` with the step and Google's status code, never with what was searched.

## Privacy requests (operator review)

Users file privacy requests from Account security. Nothing happens until an operator with the
pilot `.env` resolves them (owner decision: no reviewer role in the app, soft delete only):

```
npm run privacy-admin -- list [--status PENDING] [--limit 50]
npm run privacy-admin -- show <requestId>
npm run privacy-admin -- review <requestId>
npm run privacy-admin -- reject <requestId> --note "Reason the requester will see"
npm run privacy-admin -- resolve <requestId> [--note "..."] [--name "Corrected name"] [--dry-run]
```

`resolve` acts by type: ACCESS and EXPORT open a 72-hour window in which the requester can
download a JSON export from the Privacy panel; RECTIFY applies `--name` and/or records
`--note`; DELETE (and WITHDRAW with no circle) disables the account, signs it out everywhere,
removes its authenticator and e-mail settings, revokes its pending invitations and ends its
memberships (open handovers are released and admins notified); WITHDRAW with a circle withdraws
that circle's consent so every member gets `CONSENT_REQUIRED`. Deletion is refused with
`LAST_ADMIN_REQUIRED` while the account is the only admin of a circle that still has members:
appoint another admin first. `--dry-run` runs every step inside a transaction and aborts it.
The CLI prints ids, names and masked e-mail addresses only. The account row is soft-deleted like
every other deleted record (hidden from reads, outside unique indexes), so the same e-mail can
register again; the stored records remain for a retention decision.

## Logs

The server writes one JSON object per line to standard output; on Render they are under the
service's **Logs** tab. `docs/04` ("Logging") has the rules and the full field list.

- **Every request** has one line when its answer has been sent:
  `{"time":"…","level":"info","event":"request","requestId":"…","userId":"…","groupId":"…","method":"POST","route":"/api/v2/groups/:id/tasks","durationMs":42,"status":201}`.
  A refusal (4xx) is `"level":"warn"` with the error `code`; a failure (5xx) is `"level":"error"`
  with `errorName`, `errorCode` and `frames` (where it was thrown). Slow answers (one second or
  more) are warnings with `"slow":true`.
- **Finding a problem someone reports.** An error message on the screen shows `Reference 6F9619FF`
  after a server failure: search the log for `"requestId":"6f9619ff` (the first eight characters
  of the request's id, lower case). The crash screen shows the reference of its own report: the
  same search finds the `"event":"client"` line.
- **How much is written.** `LOG_LEVEL` is `debug`, `info` (default), `warn` or `error`. Health
  checks, the screen's five-second poll and files of the app are written only at `debug`.
- **What is never written:** anything a person typed, any secret, any error message, any request
  or response body. Only ids, codes, counts and stack locations.
- **How long they are kept** is the host's setting, not the app's. Render's documentation lists
  7 days for a Hobby workspace; longer needs a paid workspace or a log stream to another
  provider (Render → Settings → Log Streams).

## Secret rotation (JWT_SECRET)

All keys derive per purpose from `JWT_SECRET` (see `server/keys.mts`); stored secrets and access
tokens carry a key id. To rotate:

1. Generate a new secret (`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`).
2. On the host set `JWT_SECRET_PREVIOUS` to the current value and `JWT_SECRET` to the new one;
   redeploy. Signed-in users keep working: their tokens name the previous key, and the next
   refresh issues tokens under the new key.
3. From a machine with the same two values in `.env`, run `npm run reseal -- --dry-run`, then
   `npm run reseal`. It re-encrypts authenticator secrets, pending enrollments and invite codes
   under the new key and prints counts only.
4. After 72 hours (the invite lifetime), remove `JWT_SECRET_PREVIOUS` and redeploy.

First deployment of this build: deploy, then run `npm run reseal` once to move values written
before key ids existed. Do not run it before the deploy; the previous build cannot read the new
format. Access tokens issued by the previous build are refreshed transparently on first use.
