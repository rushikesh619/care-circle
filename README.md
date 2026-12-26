# CareCircle v2.2 — Consolidated documentation

The app is presented to users as **Ovi** (provisional name, December 2026); the repository, packages and infrastructure keep the CareCircle name.

**Current engineering baseline · 8 December 2026**

This is the replacement documentation set for CareCircle. It combines the original PRD/FSD, technical design and API/event contract with the 78-finding v2.0 remediation, v2.1 offline bug fixes and v2.2 responsive UI redesign. No previous document or patch note is required to interpret this baseline. Original files and prototype are unchanged. No new product or wire-protocol version is implied.

## Read these six documents

| Document | Authoritative responsibility |
|---|---|
| [01 Product & functional specification](docs/01_PRD_FSD.md) | Scope, actors, permissions, business rules, workflows, acceptance criteria |
| [02 Technical architecture & database](docs/02_Technical_Design_Schemas.md) | Data models, constraints, indexes, transactions, outbox, background jobs |
| [03 REST & real-time contract](docs/03_API_Real_Time_Contract.md) | Endpoints, DTO conventions, events, synchronization and errors |
| [04 Security, privacy & operations](docs/04_Security_Offline_Operations.md) | Identity, file security, offline storage/replay, failure recovery, infrastructure |
| [05 UI/UX design & interaction](docs/05_UI_Design_System.md) | Responsive screens, visual tokens, component and interaction states |
| [06 QA, traceability & verification](docs/06_QA_Traceability_Verification.md) | 78 audit findings, test gates, executed evidence, known gaps and approval decisions |

Machine-readable contracts: [OpenAPI 3.1](contracts/openapi.json), [AsyncAPI 3.0](contracts/asyncapi.json). The REST `info.version` is 2.4.0 after the vault increment; AsyncAPI remains 2.0.0. The product baseline remains v2.2 and `/api/v2` and event schemaVersion 2 are unchanged. Recorded test outputs are in `qa/`.

## Implementation and QA progress

See the [consolidated implementation and QA roadmap](docs/07_Implementation_QA_Roadmap.md) for current feature status, five QA phases, CI evidence, blockers and agreed execution order. The six documents above remain normative specifications; the roadmap tracks delivery and verification separately.

## Source-of-truth rules

01 defines business behavior; 02 specifies persistence; 03 and the machine contracts define transport; 04 defines security and reliability; 05 defines interaction and presentation; 06 defines verification. A conflict is a release blocker, not permission to pick whichever document is convenient. Role and ownership constraints must hold across all layers. Retain the latest v2.2 prototype as a reference UI, not a security boundary or a production backend.

## Consolidated decisions replacing historical behavior

| Original or superseded approach | Current baseline |
|---|---|
| Embedded group membership / global demo role | Normalized group memberships; per-group role |
| Single task lifecycle including DECLINED and OVERDUE | Assignment + execution state; decline history, overdue derived |
| REMINDED dose status | Separate reminder delivery state; MISSED means unconfirmed |
| Schedule generation without slot identity | Versioned schedules and one unique active scheduled slot |
| Client timestamp Last-Write-Wins | Expected-version CAS and explicit conflict review |
| Broadcast clinical payloads to group rooms | Authorized per-user minimal invalidation and snapshot recovery |
| Client S3 key plus HEAD, direct presigned GET | Bound upload session, validation, immutable object, authorized content gateway |
| 15 MB upload cap | Defined as 15 MiB (15,728,640 bytes), pending owner approval |
| Raw invite token and direct redemption | Hashed secret, intended recipient or admin approval, atomic usage |
| Offline team hidden | Last authorized roster, read-only with freshness |
| Offline dose card remains actionable | Pending overlay, canonical status retained, duplicate actions suppressed |
| Earlier visual styling | Responsive v2.2 clinical palette and seven-screen layout |

## Engineering readiness and pending approval

The design addresses 78 audit findings at specification level. It is not verified production remediation. The latest recorded local domain result is 16/16; browser regression used mocked queue storage. Native IndexedDB, durable cache restoration, backend, external dependencies, security/legal review and production load testing remain pending. The Ovi name and Care ring mark are in the app but provisional until the trademark check. Detailed decisions, limitations and release gates are in 06.

## Run the reference prototype

Open [prototype/CareCircle_Preview.html](prototype/CareCircle_Preview.html) in Chrome or Edge. For storage features requiring a secure context, run from the project root:

```sh
cd prototype
python -m http.server 8080 --bind 127.0.0.1
```

Then open http://127.0.0.1:8080/CareCircle_Preview.html. On Windows use `py` instead of `python` if necessary.

For source development, with Node.js 22 and npm installed:

```sh
cd prototype
npm install
npm run dev
# Open http://127.0.0.1:5173
npm test
npm run build
```

Local domain tests can also run without npm dependencies: `node --test prototype/domain.test.mjs` from the project root. Dependency installation and production build are not part of this packaging verification. The portable HTML uses a legacy embedded React runtime; the source targets React 18.3.1. Review dependencies and generate a lockfile before production engineering. The package.json version is retained from the original source and is not the documentation release version. No production backend, credentials or real patient data are included.

## Folder ownership and maintenance

- `docs/` and `contracts/`: sole active specification baseline. Update related documents together; REST specification revision 2.4.0; AsyncAPI 2.0.0.
- `prototype/`: latest runnable demonstration and editable source. Not a production security boundary.
- `qa/`: prior verification evidence plus packaging checks and fresh local domain test output. See document 06 for the active QA plan.
- `assets/`: existing screenshots, historical logo concepts, and `assets/brand/`: the selected **Ovi** Care ring brand kit (provisional until the trademark check; see BRAND.md there and document 05).
- `archive/`: original source files and historical engineering ZIPs, plus the combined Markdown reference. Do not use these as active requirements or edit them to implement changes.
- `CHANGELOG.md`: maintain concise release history, not duplicate specifications.
- `.gitignore`: excludes dependencies, build output and local secrets. Initialize a Git repository if desired; archive files are excluded by default to avoid duplicating history in Git. Keep a separate backup of the archive before removing it.

No business rules, API wire formats or prototype behavior have been changed by this packaging step. QA evidence from earlier releases is historical; fresh checks are separately named.

## Incremental implementation (production-foundation branch)

See [app/README.md](app/README.md) for the MongoDB Atlas-backed synthetic-only staging build, local application run instructions, and limitations. The production release remains **NO-GO**; the six specifications and both wire contracts are unchanged as normative requirements. See the updated QA status in document 06. Do not deploy the staging app or enter actual patient information.

Database hosting decision: MongoDB Atlas is the selected database service; no local MongoDB installation is required. The current build permits only an isolated `carecircle_synthetic` database. Production Atlas configuration and validation remain release gates.

### Synthetic account onboarding increment
Register/sign in using fictional @example.test identities, operator-issued verification, TOTP setup, session rotation/logout and consent-gated synthetic care group creation. See [application setup](app/README.md). This is not live contact verification or production authentication. The owner reported successful Atlas seed and application startup for the preceding increment; the new identity routes have not been live-tested.

### Group and team increment
Synthetic group profile/contact editing, one-time bound invitations, multi-use approval, membership changes, leave and admin promotion are implemented as candidate staging code. See [app/README.md](app/README.md). Existing data and Atlas settings preserved; integration tests remain required.

### Group UX correction increment
Invitation code replacement, current-session MFA step-up, admin-only pending applicant identity, session retry, revoked group fallback and floating mutation feedback. REST contract revision 2.1.0 (same /api/v2 base); async event contract unchanged. No new production closure.

### Onboarding and SOS correction
REST specification 2.2.0 (same API base): creator-only invite reveal with encrypted storage, synthetic contact confirmation, user MFA enrollment flag. Dedicated first-circle onboarding, conditional login MFA, SOS health fields, single code display and existing transparent emblem. No production closure; regression testing pending.

### Core care workflows increment
Implemented candidate task lifecycle, medication regimen and dose history, source-filtered timeline/audit, emergency notes and local reconciliation worker (`npm run worker`). See app/README.md for synthetic test instructions and limitations. Not a production release.

Added authorized in-app notification inbox and read-state updates. Delivery to external devices remains pending.

Timeline enrichment and height-responsive sidebar navigation: REST specification 2.3.0 adds optional event detail/actor fields without changing the API base. Historical data remains intact.

### Vault increment
Optional private S3/ClamAV document pipeline and Vault UI, source-authorized document timeline/count, task evidence and prescription links. Setup: [app/VAULT_SETUP.md](app/VAULT_SETUP.md). Existing Atlas-only staging still runs. Real storage/scanner integration tests remain open. No production acceptance claim.

### Engineering standards
See [CODING_STANDARDS.md](CODING_STANDARDS.md) for ES2024, ESLint/TypeScript, Prettier, staged checks and CI. Committed npm lockfile, formatted active app, corrected initial TypeScript diagnostics, and ran GitHub Actions: syntax checks, strict TypeScript, 54 unit tests and Vite build passed; Prettier and tests passed on the verified formatted source. Strict frontend ESLint debt remains; no production or live integration closure.

### Type-safety remediation

Resolved the previous frontend lint debt with OpenAPI-generated types, runtime response checks, async handlers and stable effect callbacks. All 24 original server implementations are migrated to strict, erasable TypeScript with existing `.mjs` compatibility entry points. Node 22.18.0+ required. GitHub Actions run 48314558070 passed lint, formatting, strict types, contract checks, 60 tests and build. Live Atlas/S3/ClamAV integration and browser regression testing remain pending. See [CODING_STANDARDS.md](CODING_STANDARDS.md).
