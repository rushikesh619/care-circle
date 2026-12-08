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

Implemented: scoped group/snapshot/roster/task reads, dose acknowledgment and checklist mutation with version checks, group transaction fence, idempotency, audit/outbox intent. No outbox delivery, worker, account registration/MFA, real notifications, vault, full offline queue, or deployment. Contract pagination, database validators, independent session revocation race tests and full response conformance remain incomplete. All unsupported API operations return a failure, never fabricated success. No production readiness claim.

Dependency installation, type-check, build, live Atlas integration and end-to-end browser verification have not been executed in the editing environment. Generate and review the lockfile before deployment work.
