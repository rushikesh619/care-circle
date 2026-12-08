# CareCircle — synthetic staging foundation

This is an incremental implementation, **not production ready**. It deliberately refuses non-local MongoDB, binds to loopback and requires an explicit synthetic stage. Do not enter real patient data. The existing prototype remains the reference for full UI behavior.

## Run locally
Requires Node 22+, npm and a local MongoDB replica set named rs0. For example start a local MongoDB instance with replica set rs0 and initialize it with mongosh rs.initiate(). Do not expose it to the network.

Copy .env.example to .env, generate a unique secret, then:
```sh
cd app
npm install
node --env-file=.env server/seed.mjs
node --env-file=.env server/index.mjs
```
In a second terminal run npm run dev, then open http://127.0.0.1:5173 and paste the generated short-lived synthetic token. To serve a compiled app from the API, run npm run build and use http://127.0.0.1:8080. Run npm test for reference and new rule tests. Never commit the token, secret or local database. Regenerate the test fixture/token when expired.

Implemented: scoped group/snapshot/roster/task reads, dose acknowledgment and checklist mutation with version checks, group transaction fence, idempotency, audit/outbox intent. No outbox delivery, worker, account registration/MFA, real notifications, vault, full offline queue, or deployment. Contract pagination, database validators, independent session revocation race tests and full response conformance remain incomplete. All unsupported API operations return a failure, never fabricated success. No production readiness claim.

Dependency installation, type-check, build, Mongo integration and end-to-end browser verification have not been executed in the editing environment. Generate and review the lockfile before deployment work.
