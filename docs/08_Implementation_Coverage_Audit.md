# CareCircle – Implementation coverage audit

Last reconciled: 14 December 2026 (IST). Owner: CareCircle engineering and QA.
Release decision: **NO-GO for production / real patient data**.
This is the living implementation coverage register, not a new specification or a substitute
for test execution. Requirements remain in [documents 01–06](01_PRD_FSD.md), the
[78-finding acceptance matrix](06_QA_Traceability_Verification.md) and the API contracts.
Execution priorities remain in [document 07](07_Implementation_QA_Roadmap.md).

## Current verified baseline and candidate

| Branch / checkpoint | Exact source | State |
| --- | --- | --- |
| production-foundation | [9ffca19](https://github.com/rushikesh619/care-circle/commit/9ffca19c836f766c0921a1458349f7be20b6faf6) | Synchronized synthetic integration baseline; 400 tests and extended load verified; no release |
| Active QA candidate | [9ffca19](https://github.com/rushikesh619/care-circle/commit/9ffca19c836f766c0921a1458349f7be20b6faf6) | All four standard workflows passed |
| Previous integration baseline | [577680b](https://github.com/rushikesh619/care-circle/commit/577680bc6dfb40160c79a095458d14bad9750fab) | Historical Redis foundation checkpoint |
| Previous all-green QA checkpoint | [f5264ce](https://github.com/rushikesh619/care-circle/commit/f5264ceb3947a5a63a6fe2a0105fa6081cebbf48) | All four standard workflows passed; not promoted |
| Historical expansion failure | [ab2597e](https://github.com/rushikesh619/care-circle/commit/ab2597e035c98a12a5cc4044e88508a43d00b339) | Three standard workflows passed; full QA failed four cases |
| Previous all-green QA checkpoint | [e3e9269](https://github.com/rushikesh619/care-circle/commit/e3e9269d8a16834d96a0983725c034dbab5b1483) | Four standard workflows, 295 tests and 71 full QA stages passed; not promoted |
| Previous all-green QA checkpoint | [bb2c994](https://github.com/rushikesh619/care-circle/commit/bb2c9941f8701c58cdc7fba120ddc0a2d61307c3) | Four standard workflows, 369 reported tests and 72 full QA stages passed; not promoted |
| Business-write QA candidate | [aaf4100](https://github.com/rushikesh619/care-circle/commit/aaf41003371aca8f484c4542cd5569a5f84b1e8c) | 3/4 workflows, 383/384 reported tests, 71/72 stages; one mobile login rate-limit failure; not promoted |
| Previous all-green QA checkpoint | [7a7cec7](https://github.com/rushikesh619/care-circle/commit/7a7cec76a3edcc60a205a4e258a3cfaadd8222f0) | 4/4 workflows, 384/384 reported tests, 74/74 stages; not promoted |

Use these checkpoint SHAs rather than a moving branch as historical evidence.
Do not report candidate-only code as present on production-foundation.

### Status vocabulary

| Status | Meaning |
| --- | --- |
| Pending | Required implementation not established |
| Partial | Some requirements implemented; material gaps remain |
| Implemented | Source exists for named scope; not necessarily executed |
| Verified (scope) | Named scope passed on an identified SHA and run |
| Failed | An executed assertion or gate failed |
| Blocked | Prerequisite or dependency prevents execution/acceptance |
| Not run | No execution evidence for this scope |
| Production accepted | All applicable release, provider and policy approvals obtained |

Record feature implementation and QA verification independently. A passing test suite does not
close an entire requirement or audit finding. No production acceptance is recorded.

## CareCircle – QA implementation coverage audit

### A. Required QA coverage matrix

All 15 requested categories have some implemented test code or profile configuration.
None of the broad categories is claimed exhaustively covered. Baseline verification below
refers to f5264ce. Section I preserves historical failure evidence; section J records successful
regression results on e3e9269. Latest scoped verification is 9ffca19 (section D and extended load verification below).

| ID | Requirement | Verified baseline scope | Expansion scope and latest result | Remaining coverage / acceptance | Priority |
| --- | --- | --- | --- | --- | --- |
| QA-01 | Transaction failure injection | Dose rollback at four collections; vault rollback; exact retry | Checklist rollback plus five completion, three regimen-edit and one membership-removal rollback cases passed | All critical mutations, commit/worker crashes and multi-node transactions | Critical |
| QA-02 | Expanded API integration tests | 48 expanded tests; 78 REST operations inventoried; selected GET response schemas, auth, pagination and isolation | 46 mounted write and 24 GET operations reject missing/invalid bearer; 71 schema cases, handover lifecycle and legacy-null regression passed | All applicable methods, live response/errors and business rules per operation | Critical |
| QA-03 | Accessibility | Eight live browser cases pass in total; signed-out and caregiver screen axe/keyboard checks | Privacy intake and medication acknowledgement axe/keyboard journey passed on desktop/mobile | Full role/screen/state coverage, focus, screen readers, reflow and manual WCAG 2.2 AA | High |
| QA-04 | Visual regression | Four reviewed signed-out desktop/mobile viewport comparisons passed | Baselines retained | Reviewed workspace, components, tablet, loading/empty/error/modal and theme references | High |
| QA-05 | All user journeys | Live login, registration navigation, caregiver workspace and existing functional cases | Handover lifecycle, persisted dose and privacy intake | Complete real browser mutations, vault upload/preview, invitations, consent, account recovery, offline/reconnect | High |
| QA-06 | Role-based authorization | Group/task isolation, assignment access, removal and expired sessions | 17-operation four-role read matrix, cross-group and revoked recipient checks; expanded write-role checks across handovers, invitations, medication and membership operations passed | Complete write role matrix, remaining resource/account reads and concurrent permission changes | Critical |
| QA-07 | Positive/negative/boundary scenarios | Invalid token/body, pagination/cursor and selected state/business rules | 71 schema cases including six additional conditional-schema tests passed | Remaining conditional variants, live API boundaries and business decision tables | High |
| QA-08 | k6 integration | Authenticated snapshot smoke, 0% request error, p95 20.52 ms | Extended 50-VU load passed: 32,023 requests, 64,044 checks, p95 18.62 ms; resource and integrity checks | Execute stress, spike and soak; calibrate production workloads | High |
| QA-09 | Network failures | Mongo, Redis, S3, ClamAV disconnects, latency/timeouts and recovery | Bandwidth throttle, reconnection (10.272 s and 0.015 s), combined storage/scanner outage and staged recovery passed | Packet loss/reset, other combined dependency failures, browser/offline and provider failures | High |
| QA-10 | Concurrent workloads | Bounded snapshots, dose/document concurrency, concurrent outage reads | Concurrent checklist/dose and independent mixed smoke passed | Multi-role mixed operations, conflict matrix, multi-instance/workers | High |
| QA-11 | Load | Bounded smoke only; load profile configured, not run | Up to 50 independent VUs for 10 minutes | Execute and record resource/latency/error/integrity results | High |
| QA-12 | Stress | Profile configured, not run | Up to 250 independent VUs for 10 minutes | Execute; characterize saturation and recovery, not production capacity | High |
| QA-13 | Spike | Profile configured, not run | 10 to 250 independent VUs, about 4 min 20 sec | Execute; verify recovery and data integrity | High |
| QA-14 | Soak | Segmented two-hour profile configured, not run | Continuous two-hour profile, 50 VUs, staggered refresh rotation | Execute; session lifetime, resource trends, memory leaks and integrity | High |
| QA-15 | Disaster recovery | Scoped BSON backup/restore and service recovery | S3 object round-trip and isolated three-node Mongo election passed | Full database/storage/Redis/jobs restore; app-level failover; infrastructure recovery; agreed RPO/RTO | Critical |

### B. Test infrastructure and release coverage

| ID | Layer | Status / scope | Remaining |
| --- | --- | --- | --- |
| QA-INF-01 | Centralized disposable QA | Verified: npm run qa:full, real API, synthetic Mongo replica set, Redis, Moto, ClamAV, Toxiproxy | Multi-instance API and worker topology |
| QA-INF-02 | Test inventory and traceability | Partial: 78 operations, 78 CC IDs inventoried; 70 findings have scoped mappings (not full acceptance), eight require mapping | Explicit acceptance evidence for each applicable case; inventory is not test coverage |
| QA-INF-03 | Static quality | Verified: contracts, syntax, ESLint, Prettier, TypeScript, build on f5264ce | Maintain gates for next increment; all four workflows passed on 7a7cec7 |
| QA-INF-04 | Unit and integration | Verified scoped suites | Increase measured domain/branch coverage; no artificial test counts |
| QA-INF-05 | API/event contract | Verified 78 REST operations and 1,000 schemas/reference checks | Full live request/response, AsyncAPI event behavior and compatibility |
| QA-INF-06 | Cross-browser/responsive | Verified 32 mocked browser tests and 12 live cases; desktop/mobile live | Real Firefox/WebKit journeys, tablet and broader device matrix |
| QA-INF-07 | Supply chain and source security | Verified npm audits, Gitleaks, Semgrep, Trivy local hardened images | Maintain gates; production images, external infrastructure and independent review |
| QA-INF-08 | DAST | Verified passive ZAP synthetic baseline | Authenticated DAST, authorization adversarial testing and penetration review |
| QA-INF-09 | Reporting | Verified logs, HTML, JSON, JUnit, CI artifacts | Link each requirement/test/result and preserve exact SHA |
| QA-INF-10 | Offline and sync | Partial staging tests | IndexedDB reload, account partition, conflict, partial replay, expiry/revocation, multi-tab |
| QA-INF-11 | Real provider acceptance | Pending | Actual Atlas/AWS/email/SMS/push with controlled synthetic fixtures and approved credentials |
| QA-INF-12 | UAT and release | Pending | Product, security, privacy, deployment/rollback, monitoring and release approval |

### C. Five QA phases

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Failure remediation / security baseline | Initial scope verified; ongoing security gates |
| 2 | External service integration | Partial: local Mongo/S3 emulator/ClamAV/Toxiproxy/Redis verified; remaining providers and distributed services pending |
| 3 | Functional and UI | Partial: initial live and mocked suites verified; complete coverage pending |
| 4 | Performance and resilience | Partial: smoke, 50-VU extended load, resource samples and scoped resilience verified; stress/spike/soak pending |
| 5 | Production acceptance | Pending; NO-GO |

### D. Latest successful exact-SHA evidence

9ffca19 passed isolated extended load run 49236398836 and all four standard workflows
49245156460, 49245156451, 49245156454, 49245156408. See the detailed extended load and
branch synchronization records below for links. Full QA reports 400 tests passed, zero failures.

| Suite | Passed | Failed |
| --- | ---: | ---: |
| Unit | 91 | 0 |
| Core integration | 11 | 0 |
| Mocked cross-browser | 32 | 0 |
| Live browser | 12 | 0 |
| Vault services | 6 | 0 |
| Vault HTTP | 8 | 0 |
| Vault faults | 6 | 0 |
| Mongo faults | 4 | 0 |
| Redis integration | 2 | 0 |
| Expanded API | 48 | 0 |
| Transaction and recovery | 5 | 0 |
| Business journeys | 27 | 0 |
| Contract boundaries | 71 | 0 |
| Authentication and role matrix | 67 | 0 |
| Identity lifecycle | 3 | 0 |
| Distributed recovery | 6 | 0 |
| Replica failover | 1 | 0 |
| Total reported tests | 400 | 0 |

Counts exclude k6 and separate gates. 70/78 findings have scoped mappings, eight unmapped.
Extended 50-VU load passed 32,023 HTTP requests, 64,044 checks, zero errors, p95 18.618 ms.
Stress, spike and continuous soak remain NOT RUN. See historical sections for earlier results.
Production acceptance remains NO-GO.

### E. Source and test traceability

| Scope | Source / evidence |
| --- | --- |
| Baseline API | [expanded API](../app/qa/expanded-api.test.mjs), [integration](../app/qa/integration.test.mjs) |
| Baseline rollback and restore | [transaction recovery](../app/qa/transaction-recovery.test.mjs) |
| Expansion API and boundaries | [business journeys](../app/qa/business-journeys.test.mjs), [contract boundaries](../app/qa/contract-boundaries.test.mjs) |
| Live UI | [QA foundation browser suite](../app/tooling/live-e2e/qa-foundation.spec.mjs) |
| Performance | [k6 runner](../app/qa/k6-run.mjs), [workload](../app/qa/k6-snapshot.mjs) |
| Network and DR | [Mongo faults](../app/qa/mongo-faults.test.mjs), [vault HTTP](../app/qa/vault-http.test.mjs), [replica election](../app/qa/replica-failover.test.mjs) |
| Requirement inventory | [traceability generator](../app/qa/traceability.mjs), [authoritative CC-001–078 matrix](06_QA_Traceability_Verification.md) |
| Reports and execution | [QA automation](../app/QA_AUTOMATION.md), [full QA workflow](../.github/workflows/full-qa.yml) |

Expansion source paths are present on the synchronized QA candidate, not production-foundation. Do not infer that
all 78 CC findings have automated evidence. Preserve individual acceptance ID QA-CC-nnn,
applicable operation, role, fixture, expected result, actual result, test path and defect link.

## CareCircle – App development implementation coverage audit

### F. Application module inventory

Status is for the synthetic application foundation, not the prototype or production.
The QA expansion adds tests and corrects an existing task DTO defect, not new application features. Core module evidence is
scoped to existing source and successful synthetic tests; no assertion that all feature
requirements are complete.

| ID | Module | Implementation scope | Feature status | QA / remaining acceptance |
| --- | --- | --- | --- | --- |
| APP-01 | Account identity | Synthetic registration, verification, login, logout, refresh, reset, TOTP MFA and step-up | Partial | Initial identity regression; real contact proof, secure production cookie/TLS, MFA recovery and complete abuse/race tests pending |
| APP-02 | Care circles and recipient profile | Create/edit, membership-scoped overview, recipient details (date of birth, gender, blood group, allergies, conditions, hospital, insurance), fictional emergency contacts, SOS card with every unrecorded field shown as Unknown (pilot Phase 5a, 20 Dec) | Partial | Snapshot and isolation verified; profile rules and SOS rows covered by unit and mocked browser cases (5a); three-step creation with optional details and a consent choice, consent shown on the overview (5b, 20 Dec); live profile and creation journeys pending |
| APP-03 | Team and invitations | Invite creation/rotation, redemption/decision, role changes, removal, leave/admin transfer | Partial | Group and membership rules exist; full live lifecycle/race and last-admin acceptance pending |
| APP-04 | Authorization and consent | Group-scoped roles, authoritative session/membership checks, transaction fence, consent checks | Partial | Scoped RBAC, withdrawn consent, 17-operation read role matrix and revocation verified; remaining write role matrix and policy workflow pending |
| APP-05 | Handovers | Create/edit, assign/respond, checklist, notes, complete/correct/cancel, reminders intent | Partial | Real create/accept/note/checklist/complete lifecycle and legacy-null regression passed; remaining full browser and escalation cases pending |
| APP-06 | Medications | Regimen and schedule management, dose claim/release/ack/correct, PRN and recurrence rules | Partial | Scoped API ack/rollback and desktop/mobile acknowledgement with persisted state after reload passed; remaining schedule/worker journeys pending |
| APP-07 | Medical vault | Upload session, presigned upload, byte validation, scanning, versioned storage, private sharing, gateway content, archive/restore | Partial | Local storage/ClamAV/HTTP verified; real AWS, browser upload, secure PDF preview and retention acceptance pending |
| APP-08 | Timeline and emergency notes | Scoped history, source projections, event filters and fictional emergency coordination | Partial | Initial UI navigation and projection tests; privacy/history and all mutation journeys pending |
| APP-09 | Notifications and reminders | In-app inbox, read state, Mongo-based reconciliation and alert rules | Partial | Initial rules and UI; durable BullMQ jobs, external push and worker recovery pending |
| APP-10 | Real-time and synchronization | Mongo polling, snapshot/invalidation, transactional outbox | Partial | Scoped consistency checks; Socket.IO multi-node, reconnect ordering and revocation pending |
| APP-11 | Offline | Initial queue/sync and IndexedDB-related staging capability | Partial | Persistent restore, multi-tab, conflicts, privacy purge and expiry acceptance pending |
| APP-12 | Privacy requests | Authenticated request intake, listing and idempotency; operator CLI review and resolution (export window, name correction, account soft delete, circle consent withdrawal); in-app JSON export download | Implemented (pilot scope) | Live browser intake passed on desktop/mobile; fulfilment verified by unit cases and an end-to-end run on a disposable replica set (19 Dec). Real erasure and the retention/consent policy stay with the production legal review |
| APP-13 | UI/UX | Responsive React workspace, forms, feedback, account/security and navigation | Partial | Initial desktop/mobile live plus mocked cross-browser verified; full UX, visual and accessibility coverage pending |
| APP-14 | Persistence and API | Express, Mongo replica-set transactions, indexes, API v2 schemas, audit/outbox/idempotency | Partial | Local replica-set/contract and scoped transactions verified; full migration, multi-node, audit immutability and production DB acceptance pending |
| APP-15 | Security and operations | Synthetic-only environment, browser security headers, dependency/security scans | Partial | Initial gates verified; authenticated security assessment, monitoring, deployment, backup and operational approval pending |

### G. Pending application roadmap (stable A IDs from document 07)

| ID | Feature | Implementation status | QA status | Remaining acceptance |
| --- | --- | --- | --- | --- |
| A01 | Redis | Partial; opt-in shared rate-limit foundation | Scoped verified | Cache/invalidation, persistence, multi-process HTTP, TLS/ACL |
| A02 | BullMQ | Pending | Not run | Durable queue, reminders/escalation, retries, dedupe, failed jobs and recovery |
| A03 | Socket.IO | Pending; Mongo polling is staging transport | Not run | Authenticated invalidations, group authorization, reconnect, expiry and multi-node |
| A04 | IndexedDB offline sync | Partial | Partial | Durable queue/cache, reload, conflicts, partial replay, expiry, account isolation and revoke purge |
| A05 | PDF/file hardening | Partial; raster preview and local vault | Scoped verified | Secure PDF preview, parser bounds, malicious/malformed file handling, live browser upload and AWS acceptance |
| A06 | Email/SMS verification | Partial; pilot email verification/reset promoted, operator codes retained | Unit and isolated integration cases; provider acceptance not run | Controlled provider delivery, contact-change re-verification, MFA recovery (pilot phase 3), bounce handling; SMS out of pilot scope |
| A07 | External push | Partial; inbox plus opt-in email digests promoted 17 Dec 2026 (pilot phase 1); device push out of pilot scope | QA-EXIST-12, QA-NOTIFY-01 verified (scope); real provider and hosted schedule not observed | Device/provider push delivery, real email provider acceptance, bounce handling |
| A08 | Privacy fulfillment | Partial; intake and filtered own-request list; fulfillment is pilot phase 2 (not started) | Partial | Staff authorization, export/deletion/withdrawal, retention, audit and policy |
| A09 | Production deployment/acceptance | Pending | Not run | Infra, monitoring, backup/restore, compliance, UAT, rollback and release approval |

Current pilot phase status (phases 1–5, completed increments and open owner actions) is tracked in
the [pilot development phase tracker](07_Implementation_QA_Roadmap.md#pilot-development-phase-tracker-current)
in document 07; keep these A rows consistent with it. Future feature increments
must include relevant tests and update both the module and QA rows. Do not treat the
15-module or nine-item counts as a completion percentage; requirements have unequal scope.

### H. Application source reference

See [PRD/FSD](01_PRD_FSD.md), [technical design](02_Technical_Design_Schemas.md),
[API and real-time contract](03_API_Real_Time_Contract.md),
[security/offline/operations](04_Security_Offline_Operations.md),
[UI design system](05_UI_Design_System.md), [application source](../app/src),
[server source](../app/server), [unit tests](../app/tests) and [QA suites](../app/qa).
The older README sections are historical implementation notes, not the latest status.

## Maintenance contract — update this document with every implementation increment

This document is the single combined coverage view. Do not create separate dated audit files.
Update it in the same candidate changeset when functionality, contracts, test scenarios, QA
configuration, provider integration or implementation scope changes. Update affected QA, APP and A
rows, and the relevant CC acceptance evidence. Also reconcile it when CI results change,
a candidate is promoted, a test is blocked or a defect is fixed. Maintain document 07 for
execution order and document 06 for normative acceptance; resolve conflicting claims against
actual code and exact-SHA evidence.

Required update record:

| Field | Required value |
| --- | --- |
| Reconciliation date | ISO date and timezone |
| Scope / stable IDs | QA-xx, APP-xx, Axx and applicable CC-nnn |
| Change and source | Exact candidate SHA and paths |
| Feature implementation | Pending / Partial / Implemented, with named scope |
| Verification | Verified (scope) / Failed / Blocked / Not run |
| Evidence | Exact workflow/job/artifact links and observed counts, not estimates |
| Remaining gaps | Concrete missing cases and priority |
| Promotion | Source/target SHA and actual gate decision |
| Next action | Specific follow-up and owner when assigned |

When a new commit has no execution evidence, retain the previous verified SHA and mark the
new scope unverified. Do not automatically turn CI success into acceptance of every row.
No screenshots may be auto-approved; no test/security gate or threshold may be waived to
make the tracker green. Use synthetic fixtures only. Review provider and production acceptance
separately. Update this file as part of development/review; it is not an automatic scheduled
agent or a replacement for GitHub Actions.

## Change history

| Date (IST) | Change | Evidence / result |
| --- | --- | --- |
| 2026-12-14 | Create combined living QA and application audit; reconcile verified correction and expanded draft | f5264ce all four workflows passed; f801e95 expansion preflight blocked by formatting |
| 2026-12-14 | Reconcile synchronized expansion and prepare three consolidated corrections | ab2597e: 3/4 workflows; 290/294 tests; historical failure |
| 2026-12-14 | Verify all corrective regressions and reconcile audit | e3e9269: 4/4 workflows; 295/295 tests; 71/71 QA stages |
| 2026-12-14 | Verify authentication, read roles, conditional schemas and combined dependency failure | bb2c994: 4/4 workflows; 369/369 tests; 72/72 QA stages |

## I. Expansion execution and consolidated corrective increment

Exact candidate ab2597e: [preflight](https://github.com/rushikesh619/care-circle/actions/runs/49153706245),
[quality](https://github.com/rushikesh619/care-circle/actions/runs/49153706261),
[targeted](https://github.com/rushikesh619/care-circle/actions/runs/49153706311) passed;
[full synthetic QA](https://github.com/rushikesh619/care-circle/actions/runs/49153706227) failed.
[Evidence artifact 16692782939](https://github.com/rushikesh619/care-circle/actions/runs/49153706227/artifacts/16692782939).
294 reported tests: 290 passed, 4 failed (65 schema cases, 1 replica-election case, 6 business
cases, 6 vault HTTP cases, 4 Mongo fault cases, 12 live browser cases, and prior unchanged suites).
All separate security and static gates passed. Mixed k6 smoke passed 181 HTTP requests,
360/360 checks, 0% errors, p95 22.282634 ms; 150 snapshot reads, 30 checklist mutations and
one health check. Resource samples recorded API RSS 187180–187672 KB and Mongo memory
335.2–335.3 MiB. Three-node election plus majority write took 18498 ms (synthetic only).
Extended load/stress/spike/soak are NOT RUN.

| Defect | Observed failure | Correction in candidate | Status |
| --- | --- | --- | --- |
| QA-01/02, APP-05 | QA-BIZ-01 503 at checklist after actual task create/accept/note | Omit absent optional outcome from wire DTO, prevent new BSON null outcome, regression for legacy null, retain complete lifecycle and missing-checklist negative case | Verified on e3e9269; see J |
| QA-09 | QA-NET-02 first post-reopen snapshot returned 503 | Require correct snapshot within 30-second synthetic recovery budget; validate fail-closed intermediate responses and log elapsed time for both cycles | Verified on e3e9269; see J |
| QA-03/05, APP-06 | QA-UI-03 timed out awaiting ack on desktop/mobile; required confirmation auto-dismissed | Explicitly verify/accept confirmation; assert persisted TAKEN state after reload | Verified on e3e9269; see J |

All four failed cases were resolved in the exact candidate run recorded in section J.
No application-level failover or production DR acceptance claimed. Production remains unchanged.

## J. Verified corrective QA checkpoint

Full QA run 49155499985 verifies the exact e3e9269 source and the previous defect corrections.
QA-BIZ-01 and QA-BIZ-02 both passed; the missing-checklist negative case and persisted
completion are verified. QA-NET-02 passed both recovery cycles within the 30-second synthetic
budget (10.018 s and 0.017 s). QA-UI-03 passed on desktop and mobile with actual confirmation,
real acknowledgement and persisted TAKEN after reload. All 12 live cases and four reviewed
signed-out screenshot comparisons passed. Three-node election and majority write took 18.498 s.
The successful evidence is scoped to the disposable environment, not a production RPO/RTO.

Next consolidated scope: complete operation/role/CC mappings and business journeys, expand
workspace visual and accessibility acceptance, offline/reconnect and simultaneous dependency
faults, app-level failover and broader recovery. Run extended k6 profiles against an identified
candidate, retain resource and integrity evidence, and update this document with actual results.
No new paid service or production-data use is authorized by this checkpoint. Maintain existing
quality and security gates. Advance production-foundation only at agreed verified integration checkpoints; production acceptance remains separate.

## L. Authentication and dependency coverage increment verified

Starting from the verified e3e9269 code and documentation checkpoint b015471, add explicit
missing/invalid bearer tests for 46 mounted bearer-protected write operations, separate explicit unavailability checks for the two unimplemented device operations, invalid refresh
cookie cases, and a 17-operation group/resource read role matrix (four roles, cross-group denial
and revoked recipient). Retain 24 protected GET auth tests. Five public auth operations
still require complete positive/negative lifecycle acceptance; authentication rejection does not
establish all positive, boundary or role-based mutation coverage. Add simultaneous S3/scanner
outage and staged recovery with exact object bytes and one committed document. All new cases passed on bb2c994 in full QA run 49216277132. No production promotion.

Remaining: complete write role matrix, real positive/negative flows per operation, full CC
acceptance, full workspace visuals, offline and multi-instance recovery, extended profiles.

The contract boundary suite also adds explicit FIXED_TIMES, INTERVAL_HOURS and PRN variants,
conditional invitation identity, declined-assignment reason and skipped-dose reason cases. These
are request-schema tests rather than complete business acceptance. The two device operations
remain pending feature implementation; unavailability checks do not establish authentication coverage.

Exact evidence: 67/67 authentication/role tests (46 protected write cases, inventory case,
two-device unavailability case, refresh-cookie case, read-role parent and 17 nested read cases).
Each mounted protected write rejects missing and invalid bearer; 24 GET cases remain green.
The two unmounted device routes fail closed with 503; feature implementation remains pending.
71/71 contract-boundary tests, including six new conditional cases; six vault fault tests passed,
including QA-NET-03 simultaneous storage/scanner outage and recovery. Inventory artifact contains
20 scoped CC mappings and 58 unmapped findings; none are accepted solely because mapped.
Mongo election/majority-write 18.500 s; reconnection 10.272 s and 0.015 s.
Next: remaining business-write role and rollback journeys, CC acceptance mapping, workspace
visual review, offline and multi-instance recovery, extended performance execution. No change to
production-foundation or production release decision.

## M. Consolidated business-write and rollback increment — executed, one unrelated browser failure

Base: verified bb2c994 (369 tests, 72 stages) and reconciled audit 4d53a3f.
Added six real API business scenarios: decline/reassignment/cancellation; invite creation,
approval, bound single-use concurrent redemption and secret-free listing; last-admin denial,
member removal/unassignment; regimen create/PRN/edit/stop with immutable dose snapshot;
claim/release/skip/correction history; privacy intake ownership, idempotency and group isolation.
Nine targeted transactional failure cases cover completion (five collections), regimen edit
(three collections) and membership removal/unassignment (one collection). Verify durable
state, fences, audit/outbox/idempotency, retry and relevant history; no test waiver.
Existing business suite and centralized runner are retained. Twelve new scoped CC mappings
bring authored mapping count to 32/78; acceptance remains separate and partial.
All 15 new cases passed in full QA 49219303410 (22/22 business cases). Complete write role matrix,
remaining operations, remaining CC evidence, UI/visual/offline, extended performance and
application-level failover remain open. No production promotion.

## N. Business-write verification and auth-window correction

Exact aaf4100: [preflight](https://github.com/rushikesh619/care-circle/actions/runs/49219303307),
[quality](https://github.com/rushikesh619/care-circle/actions/runs/49219303369),
[targeted](https://github.com/rushikesh619/care-circle/actions/runs/49219303418) passed;
[full QA](https://github.com/rushikesh619/care-circle/actions/runs/49219303410) failed.
[Evidence artifact 16721215069](https://github.com/rushikesh619/care-circle/actions/runs/49219303410/artifacts/16721215069).
383/384 tests passed; 71/72 stages passed, no blocked stages. All 22 business cases passed,
including six new journeys and nine new rollback cases. Auth/role 67/67, schema boundaries
71/71, unit 91/91, mocked browser 32/32, live browser 11/12; all other stages passed.
The one failure was QA-UI-02 live-mobile login: captured screenshot shows RATE LIMITED
and the heading did not appear. Source auth.mts enforces 30 auth requests per IP per 60 seconds;
independent synthetic suites share a loopback IP, so accumulated traffic can exhaust that window.
Correction: the isolated runner records two bounded 61-second expiry stages before the auth-role
matrix and live browser suite (after k6), without resetting counters or changing the application.
Browser login assertions now check the real POST /api/v2/auth/login status before the workspace.
No assertion, security rule, test retry, snapshot baseline or production rate limit is weakened.
Correction requires exact-SHA full execution; do not report aaf4100 as an all-green checkpoint.
Keep bb2c994 as the last all-green QA checkpoint and production-foundation unchanged.

## O. Auth-window correction verified — 14 December 2026 IST

Exact 7a7cec7 passed all four workflows and full QA 49221441188, artifact 16720873872.
Both 61-second auth-window stages passed without resetting counters or changing the app.
QA-UI-02 passed on desktop and mobile; all 12 browser tests and all 22 business cases passed.
All 384 reported tests and 74 stages passed; no failed or blocked stages. Existing security,
formatting, types, builds and coverage gates passed, with no blocking ZAP findings. Keep the
historical failure in N; the correction is now verified. Production remains at 577680b.
Remaining: complete applicable business/write-role and CC acceptance cases, workspace visual
references, broader accessibility/offline, application-level failover and disaster recovery,
extended load/stress/spike/soak. No production or real patient data acceptance.

## P. Consolidated identity, privacy and reconnect acceptance increment

Base: verified 7a7cec7 (384 tests, 74 stages), audit 92d212c. Add three identity lifecycle
cases (operator-seeded synthetic verification/reset challenges; concurrent refresh, reuse and
logout; actual MFA enrollment and consent-bound group creation), three group/business cases
(cross-circle roles, emergency contact attestation and invite rotation/revocation/expiry),
and one vault privacy/cross-group upload case. Extend both live workflow projects with a
real committed mutation whose response is intentionally lost, exact same-key retry, actual
browser offline lock and authoritative reconnect after a separate authorized update.
No durable offline queue, SMS/email provider, socket delivery or production recovery is claimed.
Add 18 scoped CC mappings (50/78 authored, 28 unmapped), including existing verified schedule
and outbox unit coverage; full acceptance remains distinct. New tests passed in isolated preparation run 49225208253.
Independent identity suite has a fresh auth-rate window; do not reset or weaken the limiter.
Remaining: wider write/CC acceptance, reviewed workspace visual baselines, manual accessibility,
durable offline storage, app-level failover/DR, extended performance and provider acceptance.
No production promotion.

Browser recovery cases additionally check automated axe rules on the unconfirmed, locked and
reconnected screens, keyboard activation of exact replay, and retain three screenshot artifacts
per viewport for review; these are review captures, not approved pixel-comparison baselines.

### Preparation failure and formatting stabilization

Preparation run [49224319045](https://github.com/rushikesh619/care-circle/actions/runs/49224319045)
failed after the first Prettier write pass: `qa/business-journeys.test.mjs` and
`qa/identity-lifecycle.test.mjs` remained noncompliant. No new runtime tests executed.
The isolated preparation workflow now applies up to three bounded write/check passes on
only the six changed source files, then requires the entire repository formatting check,
full preflight, contract checks and full synthetic QA before publishing a result.
No formatter version, lint rule, test assertion or quality gate is relaxed. The last
all-green candidate is still 7a7cec7 (384 tests); production remains unchanged.

## Latest isolated preparation and runtime verification — 14 December 2026 IST

Prepared commit b56c55b passed [preparation/full synthetic QA 49225208253](https://github.com/rushikesh619/care-circle/actions/runs/49225208253).
[Evidence artifact 16723457680](https://github.com/rushikesh619/care-circle/actions/runs/49225208253/artifacts/16723457680).
391/391 reported tests, 76/76 stages, zero failures or blocked stages. Identity lifecycle 3/3,
business journeys 25/25, vault HTTP 7/7, live browsers 12/12 including desktop and mobile
lost-response replay, offline lock, reconnect, keyboard retry and automated accessibility.
Six recovery screenshots retained as review evidence, not approved pixel baselines.
50/78 scoped audit mappings confirmed in the artifact inventory; 28 unmapped, not full acceptance.
Loaded-module coverage 53.67% lines, 87.66% branches, 65.54% functions; all floors passed.
Bounded 100-request test at concurrency 10: zero errors, p95 90 ms.
Mixed k6 smoke: 5 VUs, 150 iterations, 181 HTTP requests, 360/360 checks, zero errors,
p95 32.405349 ms. Mongo replica election and majority write 21.127 s; reconnection 10.272 s
and 0.018 s. No blocking security findings. Extended profiles remain not run.
The first-pass formatting failure was corrected by bounded stabilization and mandatory full checks.
The prepared candidate was fast-forwarded to qa/preflight-qa-foundation after full verification.
Standard push workflows [preflight](https://github.com/rushikesh619/care-circle/actions/runs/49227576870),
[quality](https://github.com/rushikesh619/care-circle/actions/runs/49227577032),
[targeted](https://github.com/rushikesh619/care-circle/actions/runs/49227576993),
and [full QA](https://github.com/rushikesh619/care-circle/actions/runs/49227576910)
are in progress at this documentation checkpoint. 7a7cec7 remains the previous all-four-green
checkpoint; b56c55b is fully verified in isolated preparation. No production promotion.
Remaining: full CC acceptance, remaining applicable business/write authorization and rollback,
reviewed workspace visual baselines, durable offline storage, application-level distributed
recovery, extended performance profiles and provider/production acceptance.

## Next isolated increment — distributed application and worker recovery

Candidate based on b56c55b / audit 5196a6f. Four new executable cases use a distinct run-named scratch database on the disposable loopback Mongo replica, and two actual API processes. QA-DR-03 tests abrupt post-commit process termination, exact retry on another process, restart, cross-process version races and immediate membership denial. QA-WORKER-01 injects a notification write fault, verifies rollback, advances the scheduled deadline, runs competing reconciliation workers and checks missed-dose inbox audience/deduplication/read. QA-WORKER-02 tests unique recurring slots and post-stop reconciliation; QA-WORKER-03 checks stale assignment notification denial. No automatic failover router, multi-node replica application connection, full backup restore, durable offline storage, push or socket delivery claimed. Eleven additional scoped CC mappings authored (61/78; 17 unmapped). Prior 22 desktop/mobile screenshots reviewed from artifact 16723457680: transient notifications obscure parts of mobile header and viewport-only captures omit lower content. New workspace review captures dismiss sign-in notification and use full-page screenshots. Pixel baselines remain subject to review and deterministic capture, not automatically approved. Expected 395 reported tests after successful execution. Preparation and full synthetic QA required before publication; no production change.

## Distributed-recovery first execution and notification contract correction

The previous b56c55b checkpoint passed all four standard workflows (49227576870,
49227577032, 49227576993, 49227576910). Distributed candidate preparation run
[49228622110](https://github.com/rushikesh619/care-circle/actions/runs/49228622110)
passed locked formatting, lint, type checks and preflight, but failed full synthetic QA.
[Evidence artifact 16725028031](https://github.com/rushikesh619/care-circle/actions/runs/49228622110/artifacts/16725028031).
394/395 reported tests passed. QA-DR-03 (76 ms process-stop-to-replay), QA-WORKER-02,
QA-WORKER-03 and all 12 live browser cases passed. QA-WORKER-01 passed notification write
rollback, missed-dose state/history and persisted recipient/deduplication assertions, then failed
at assert.ok(alert): test queried sourceId, which the public Notification schema deliberately omits.
Correction matches the database-backed notification id, verifies type/group/state/priority,
checks absence of internal source/user IDs, both authorized inboxes, caregiver denial by public
group/type and cross-user read denial, and verifies only the owning alert changes to READ.
No API schema, permission, runtime logic or test gate weakened. The correction requires complete
isolated QA before publication; the previous 391-test checkpoint remains all-green.

## Distributed recovery correction verified — 14 December 2026 IST

Exact prepared commit 9cbad0e passed [isolated preparation and full QA 49232860383](https://github.com/rushikesh619/care-circle/actions/runs/49232860383).
[Full evidence artifact 16726533474](https://github.com/rushikesh619/care-circle/actions/runs/49232860383/artifacts/16726533474).
Artifact summary: 395/395 reported tests, 77/77 PASS stages, zero failed or blocked stages.
All four distributed recovery cases passed, including corrected notification projection and
recipient isolation, concurrent generation and stale assignment protection. API process
stop-to-replay 78 ms; Mongo replica election and majority write 22.918 s; reconnect
10.269 s and 0.036 s. Bounded load 100 requests at concurrency 10, zero errors, p95 71 ms.
Mixed k6 smoke: 181 requests, 150 iterations, 360/360 checks, zero HTTP errors, p95
29.044241 ms. Loaded-module coverage 53.67% lines, 87.66% branches, 65.54% functions.
All coverage and security gates passed; no blocking ZAP findings. Inventory artifact
confirms 61/78 scoped audit mappings; 17 unmapped. This is not full acceptance.
All 12 live browser cases passed; full-page workspace captures await baseline review.
Candidate was fast-forwarded with six intended changed files, without force push.
Standard push workflows [preflight](https://github.com/rushikesh619/care-circle/actions/runs/49235523627),
[quality](https://github.com/rushikesh619/care-circle/actions/runs/49235523683),
[targeted](https://github.com/rushikesh619/care-circle/actions/runs/49235523606),
[full QA](https://github.com/rushikesh619/care-circle/actions/runs/49235523694)
are running at this checkpoint. Previous b56c55b remains the last all-four-green standard
checkpoint. Production remains 577680b; no real patient data or production acceptance.
Remaining: full business/CC acceptance, approved workspace visual baselines, durable offline
storage, automatic API routing and app connectivity across database election, complete DR,
extended load/stress/spike/soak and provider/production acceptance.

## Further isolated acceptance and load verification increment

Base: 9cbad0e (395 tests passed isolated QA), audit 7ca9c68. Add five executable cases:
QA-BIZ-12 real final membership-slot concurrency (one grant, one capacity rejection), QA-BIZ-13
stale client-clock mutation denial, QA-VAULT-08 recipient private document access, explicit
summary provenance, assignment write denial and linked-document sharing projection,
QA-WORKER-04 competing acknowledgment and missed-dose reconciliation with alert resolution,
QA-DB-01 actual initialized indexes, TTL definitions, unique active dose slot and hinted task
lookup explain. Add nine scoped mappings including prior vault rollback/replay evidence (70/78
mapped; eight unmapped). Scope does not equal acceptance. Expected 400 reported tests.
Preparation uses the existing 50-VU, ten-minute load profile instead of smoke, with unchanged
zero-error, 100% checks, p95 <=2s and post-run integrity gates. This is synthetic local load,
not production capacity. Stress, spike and two-hour soak remain pending. No new paid service
or production change; runner quota/cost not independently known. Full isolated verification
required before publishing. Remaining unmapped findings depend on event ordering, archive
purge, audit-writer privileges, phone identity, durable partial sync, offline SOS, socket expiry
and telemetry/push redaction. No unsupported full-coverage claims.

## Extended acceptance and 50-VU load verification — 14 December 2026 IST

Exact prepared commit 9ffca19 passed [isolated preparation and full QA 49236398836](https://github.com/rushikesh619/care-circle/actions/runs/49236398836).
[Full evidence artifact 16728128264](https://github.com/rushikesh619/care-circle/actions/runs/49236398836/artifacts/16728128264).
Artifact summary verifies 400/400 reported tests, 77/77 PASS stages, zero failed or blocked stages.
All five new cases passed: QA-BIZ-12/13, QA-VAULT-08, QA-WORKER-04, QA-DB-01.
Business journeys 27/27, vault HTTP 8/8, distributed recovery 6/6, live browser 12/12.
Inventory confirms 70/78 scoped audit mappings; eight unmapped. Full acceptance remains distinct.
Loaded-module coverage 53.67% lines, 87.66% branches, 65.54% functions; floors passed.
Bounded 100-request test, concurrency 10, zero errors, p95 74 ms.
Ten-minute mixed load: actual 600.072 s, peak 50 VUs, 26669 iterations, 32023 HTTP requests,
53.365 requests/s overall, 64044/64044 functional checks, zero HTTP errors,
mean 11.486 ms, p95 18.618 ms, maximum 59.545 ms. Thresholds and post-load integrity passed.
40 resource samples: API RSS 161088–208120 KB; Mongo connections 15 throughout; first/last
Mongo memory 353.1/399.9 MiB. Memory growth is not sufficient to establish leak or no leak;
continuous soak remains outstanding. Process stop-to-replay 92 ms; replica election and
majority write 10.573 s; Mongo reconnect 10.276 s and 0.048 s.
No blocking ZAP findings. No production capacity claim from isolated local workloads.
Previous 9cbad0e passed all four standard workflows. 9ffca19 fast-forwarded without force push.
Standard workflows [preflight](https://github.com/rushikesh619/care-circle/actions/runs/49245156460),
[quality](https://github.com/rushikesh619/care-circle/actions/runs/49245156451),
[targeted](https://github.com/rushikesh619/care-circle/actions/runs/49245156454),
[full QA](https://github.com/rushikesh619/care-circle/actions/runs/49245156408) running at this checkpoint.
Remaining stress/spike/soak, archive cleanup, audit privileges, missing identity/socket/offline
features, workspace visual baselines, full DR, production/provider acceptance. Production
remains 577680b. No real patient data. No paid external service introduced; hosted CI quota unknown.

## Verified integration branch synchronization — 14 December 2026 IST

At the user's request to synchronize the required branch structure before proceeding,
the exact tested SHA 9ffca19 was fast-forwarded to production-foundation from 577680b
(28 commits ahead, zero behind, expected-head check, no force push). All four standard
workflows passed on 9ffca19: [preflight](https://github.com/rushikesh619/care-circle/actions/runs/49245156460),
[quality](https://github.com/rushikesh619/care-circle/actions/runs/49245156451),
[targeted](https://github.com/rushikesh619/care-circle/actions/runs/49245156454),
[full QA](https://github.com/rushikesh619/care-circle/actions/runs/49245156408).
Full QA logs confirm 400/400 reported tests, no failures, no blocking ZAP findings.
[Standard regression evidence](https://github.com/rushikesh619/care-circle/actions/runs/49245156408/artifacts/16731898618).
The earlier extended load run 49236398836 on the same prepared SHA also passed.
This is synchronization of the synthetic integration baseline, NOT production release approval.

| Branch | Role / exact checkpoint |
| --- | --- |
| main | Unchanged at 60bae996; release merge remains pending |
| production-foundation | Verified synthetic integration baseline 9ffca19 |
| qa/preflight-qa-foundation | Verified active QA candidate 9ffca19 |
| qa/acceptance-load-qa-result | Immutable-in-practice historical result 9ffca19 |
| qa/coverage-audit-checkpoint | Living evidence documentation, based on 9ffca19 |
| Older prepare/result/review/phase2 refs | Historical evidence; retained unchanged |

PR #1 production-foundation -> main remains open and unmerged, with updated head 9ffca19.
No branch deleted or rewritten. Branch list reports protected=false for main and integration
branch; server-enforced protection has not been configured by this change. The existing
non-force promotion procedure and exact-SHA quality gates remain mandatory.
Post-sync workflows on production-foundation:
[quality 49248332955](https://github.com/rushikesh619/care-circle/actions/runs/49248332955),
[targeted 49248332842](https://github.com/rushikesh619/care-circle/actions/runs/49248332842),
[full QA 49248332915](https://github.com/rushikesh619/care-circle/actions/runs/49248332915)
were in progress when recorded. Keep new development isolated from this baseline.
Production/real patient data remains NO-GO; no deployment or main merge authorized.
Next: stress and spike then continuous soak, remaining applicable QA/feature gaps,
visual baselines and disaster recovery; retain acceptance and provider gates.

## Archive, audit and remaining performance verification increment

Base synchronized integration 9ffca19 / documentation d13324a. Three new executable cases:
QA-VAULT-09 checks exact 30-day retention, aged synthetic cutoff, legal hold preservation,
external byte deletion followed by injected audit-write failure, blocked restore, purge retry
and single system audit. QA-VAULT-10 checks strict one-hour expired-upload cleanup boundary,
multiple orphan object versions, committed object preservation, exact prefix-neighbor isolation
and idempotent cleanup. QA-AUDIT-01 checks earlier audit rows remain unchanged after mutations,
replay dedupe, manager-only audit access and absence of synthetic note/credential markers from
audit and outbox metadata. Database-level restricted writer privileges, telemetry and push
remain unaccepted. Three new scoped mappings authored, 73/78 total; five unmapped. Expected
403 reported tests. No production data or storage credentials; cleanup only in disposable QA
Mongo and run-named loopback S3. Existing 250-VU stress profile is selected for isolated full
QA on the new candidate. Separate spike and continuous two-hour soak execute on exact verified
9ffca19 in isolated runners. All thresholds remain mandatory, no gate relaxed. Results pending;
runner allowance/cost not independently known. No main or integration branch change.

## Retention and stress verified; parallel polling-order increment — 14 December 2026 IST

Prepared SHA 7080495 passed [retention/audit and stress run 49249606974](https://github.com/rushikesh619/care-circle/actions/runs/49249606974).
[Evidence artifact 16735021293](https://github.com/rushikesh619/care-circle/actions/runs/49249606974/artifacts/16735021293).
Full QA logs show all 403 reported tests passed, including QA-VAULT-09/10 and QA-AUDIT-01.
Stress: 250 peak VUs, 83,426 iterations, 100,213 HTTP requests, 200,424/200,424 checks,
zero errors, p95 51.016 ms, max 116.266 ms; complete synthetic QA passed.
Independent baseline 9ffca19 spike job passed in [run 49249606698](https://github.com/rushikesh619/care-circle/actions/runs/49249606698):
[spike evidence 16733209433](https://github.com/rushikesh619/care-circle/actions/runs/49249606698/artifacts/16733209433),
250 peak VUs, 18,617 iterations, 22,442 requests, 44,882/44,882 checks, zero errors,
p95 61.996 ms, max 110.217 ms. The independent two-hour soak job remains in progress.
Post-sync baseline regression 49248332915 also succeeded, with quality and targeted green.
73/78 scoped mappings authored on verified retention candidate; scope is not full acceptance.
7080495 fast-forwarded into qa/preflight-qa-foundation after exact five-file comparison.
Standard regression runs: Candidate preflight 49255787018 (in_progress); Phase 2 targeted verification 49255786816 (in_progress); CareCircle full synthetic QA 49255786765 (in_progress); CareCircle quality 49255786763 (in_progress).
Integration branch remains 9ffca19 and main remains 60bae996; no production release.

Parallel polling-order draft 0757e34 based on d13324a is running in
[isolated preparation 49255617075](https://github.com/rushikesh619/care-circle/actions/runs/49255617075).
Adds two real publisher cases and a desktop/mobile delayed snapshot case; hardens browser
snapshot/group guards and stale polling error handling. Expected independent count 404.
The branches diverged intentionally; integrate source and traceability/documentation changes
onto verified retention baseline, rerun all quality gates before publishing a combined candidate.
Expected combined count 407; combined scoped mappings 74/78 if verified. No durable offline
cache, phone verification or socket delivery acceptance claimed; four unmapped findings
after successful combination (CC-035, CC-053, CC-057, CC-066). No test waivers.

## Combined polling-order correction and browser auth isolation

All four standard regressions on retention/stress checkpoint 7080495 passed:
49255787018, 49255786763, 49255786816, 49255786765. Isolated polling candidate
[49255617075](https://github.com/rushikesh619/care-circle/actions/runs/49255617075)
passed formatting, lint, types, build and all eight distributed-recovery cases, including
QA-SIGNAL-01 and QA-SIGNAL-02. Full QA failed 2 of 404 reported cases (402 passed;
76 PASS and one FAIL stage). Live desktop and ten other live cases passed; total live
browser 12/14. Mobile prior workflow logout was not confirmed, and QA-ORDER-01 login
returned HTTP 429. The error contexts in artifact 16736359766 confirm the login RATE LIMITED
and unconfirmed logout. Logout's exact HTTP status was not recorded. The local API has
30 auth calls per 60s per IP and the browser projects share loopback. Corrected harness
runs desktop and mobile separately with a mandatory full 61-second window before each,
retaining actual auth limits, all assertions, zero retries and distinct HTML/JUnit/screenshots.
Aggregate live-browser counts still reported once in summary.json; both project stages
must pass. Both workflow tests now assert actual logout HTTP 204 before sign-in heading.
The successful retention candidate and independent polling changes are reconciled here,
including traceability (74/78 scoped mappings) and documentation; expected 407 reported
tests. No merge into active QA or integration until full isolated verification succeeds.
Soak remains running on exact baseline 9ffca19; no release promotion, no real data.

## Combined polling correction verified — 14 December 2026 IST

Exact prepared SHA a530cef passed [isolated full QA 49261834600](https://github.com/rushikesh619/care-circle/actions/runs/49261834600).
[Evidence artifact 16740316479](https://github.com/rushikesh619/care-circle/actions/runs/49261834600/artifacts/16740316479).
Artifact summary independently confirms 407/407 reported tests, 79 PASS stages, zero failed or blocked.
Live desktop 7/7, mobile 7/7, distributed recovery 8/8; both signal cases and both delayed snapshot
cases passed. Separate full authentication windows resolved mobile suite interference without
loosening rate limits. Smoke k6 181 requests, 150 iterations, 360/360 checks, zero errors,
p95 32.70438 ms. Bounded 100 requests/concurrency 10, zero errors, p95 90 ms.
Loaded-module coverage 53.67% lines, 87.66% branches, 65.54% functions; no blocking ZAP findings.
Traceability artifact: 74/78 scoped mappings, four unmapped (CC-035/053/057/066); not full acceptance.
Fast-forwarded active QA to a530cef with exact eight-file comparison, no force push.
Four standard regressions on a530cef now running: preflight 49265211624, quality 49265211564,
targeted 49265211626, full QA 49265211572. Integration stays 9ffca19 until combined standard
regressions pass, avoiding a redundant intermediate promotion of 7080495 (already all-green).
Main unchanged; no production release or real patient data.
Stress and spike passed on prior exact commits as recorded above; soak remains running on 9ffca19.
Remaining: durable offline queue/cache, offline SOS, phone proof, sockets, reviewed workspace
visual baselines, database writer privileges, full DR and acceptance. User-requested inspection
of database and storage records led to a proposed sanitized synthetic evidence export; not
implemented yet. Current artifacts are QA reports, not data dumps or retained uploaded bytes.

## Synthetic data evidence export increment

At the user's request, add automatic pre-cleanup data-evidence/index.html, MongoDB collection
counts, allowlisted record projections (maximum 5,000 per collection, explicitly marked sample
when truncated), indexes, S3 version inventory and per-document exact-version checksum and size
verification. Export only the exact known benign synthetic PNG bytes, never arbitrary staged,
rejected or malware-test content. Count-only for identity/session/invite/idempotency collections;
no secrets, email, names, note text, raw payloads or signed upload URLs. Record IDs retained
for synthetic correlation; not a BSON backup or production data exporter. Main run database
only, scratch databases cleaned by their own tests excluded. Intentional archived missing
object identified via actual fault-test checkpoint, purged object must be absent, unexpected
missing/mismatched document fails QA. Unreferenced service-test objects classified, not
automatically claimed to be unexpected or deleted. Intermediate actual database projections
record dose rollback/retry, document commit rollback/retry, purge failure/recovery and orphan
cleanup. Existing artifact upload and cleanup unchanged. Four new projection/classification
unit cases plus a mandatory real export stage. Expected 411 reported tests and 80 PASS stages
on successful isolated verification. No paid services, no production data; GitHub runner
allowance unknown. Base combined a530cef; standard regressions and two-hour soak were still
running when implementation started. Production/main remain unchanged pending approved gates.

Evidence checks also correlate each document with its actual committed upload record (group, document ID, object key/version, SHA-256 and size). Exported records and counts are bounded, sanitized snapshots rather than complete recoverable database dumps. Historical fault fixture with intentionally deleted archived bytes must match the captured test checkpoint.

## Verified synthetic data evidence and completed soak — 14 December 2026 IST

Prepared bcc4cd2 passed [isolated QA 49266438439](https://github.com/rushikesh619/care-circle/actions/runs/49266438439).
[Evidence 16740678591](https://github.com/rushikesh619/care-circle/actions/runs/49266438439/artifacts/16740678591).
Artifact summary confirms 411/411 reported tests, 80 PASS stages, zero failed or blocked.
Unit 95/95, desktop/mobile 7/7 each; all previous functional suites passed.
Loaded-module coverage 54.56% lines, 87.90% branches, 66.19% functions. Smoke 181 requests,
360/360 checks, zero errors, p95 26.493355 ms. Bounded 100 requests concurrency 10,
zero errors, p95 73 ms. Evidence export gate passed. Actual snapshot: 29 collections,
2,479 records counted, 1,835 allowlisted records exported across 21 collections, remaining
644 records count-only across eight collections. 99 groups, 489 users, 402 memberships,
101 tasks, 99 medications, 100 medication logs, 156 audit records. 35 stored object versions,
six unreferenced test objects classified (not blanket orphan-free acceptance).
All 15 document/upload references verified; 13 retained clean PNGs, one intentionally
missing archived fixture, one correctly purged. Independently recalculated SHA-256 on all
13 downloaded PNGs; all matched both recorded checksums. 16 intermediate checkpoints.
Extract artifact and open qa-results/<run-folder>/data-evidence/index.html. Not a full
database dump or production backup; scratch DBs and authentication secrets excluded.

[Soak run 49249606698](https://github.com/rushikesh619/care-circle/actions/runs/49249606698)
on exact prior baseline 9ffca19 passed both spike and continuous soak.
[Soak evidence 16742134256](https://github.com/rushikesh619/care-circle/actions/runs/49249606698/artifacts/16742134256).
400/400 tests and 77 PASS stages on that baseline. Soak duration 7200.953 s, 50 VUs,
353951 iterations, 425508 HTTP requests (59.0905/s), 850269/850269 checks, zero HTTP errors,
p95 21.952 ms, mean 13.658 ms, max 366.746 ms. 70811 successful checklist mutations and
745 successful session refreshes; post-run integrity passed. 480 resource samples,
API RSS min/max 205580/261640 KB, first/last 206932/261636 KB; Mongo first/last
368.4/682.7 MiB, 15 connections throughout. Growth warrants profiling and comparison,
not proof of leak or leak absence. All five performance profiles passed on respective
synthetic checkpoints, not all on latest source or production infrastructure.

Branch synchronization: a530cef passed all four standard regressions (49265211624,
49265211564, 49265211626, 49265211572), fast-forwarded production-foundation from
9ffca19 with expected SHA, no force push. bcc4cd2 fast-forwarded active QA from a530cef
after exact ten-file comparison. Main unchanged 60bae996, release PR remains unmerged.
New QA workflows preflight 49274022750, quality 49274022825, targeted 49274022791,
full 49274022741 running; integration post-sync quality 49274036578, targeted
49274036552, full 49274036566 running. Latest evidence scope 74/78 mapped, four unmapped;
remaining real-time/socket, verified phone, durable offline sync/offline emergency data,
workspace visual baseline approval, audit DB privileges, full disaster recovery and
provider/production acceptance. No release or real patient data; no new paid provider.

## Existing-development QA closure increment — 14 December 2026 IST

Policy: freeze verified application functionality at bcc4cd2 while closing QA debt.
Do not count undeveloped features as failed existing-functionality QA; never equate
pass rate, code coverage, scoped CC mappings or operation inventory with acceptance coverage.
All four bcc4cd2 standard workflows passed (49274022750/49274022825/49274022791/49274022741).
production-foundation fast-forwarded from a530cef to bcc4cd2, exact SHA gates and no force push.
Main remains unchanged. Separate offline candidate 49276361964 failed ESLint no-unsafe-return;
no runtime results and no promotion. Offline work remains isolated.

Add ten explicit role/ownership mutation matrices on nine already implemented REST operations:
QA-EXIST-01 edit task; 02 assign; 03/04 cancel (creator-specific family policy); 05 note;
06 checklist; 07 stop regimen; 08 dose correction; 09 dose acknowledgement; 10 emergency note.
Positive role/ownership fixtures, cross-group and prohibited roles, stale version where
applicable, exact replay and no unauthorized database side effects; non-admin actor revocation
after commit. Five QA-TX-EMERGENCY collection failure cases: note, timeline, audit, outbox,
idempotency. Each requires rollback of entire group scope and successful exact retry.
Expected 426 tests on unchanged application code (411 + 15). No new clinical feature.
Traceability JSON adds implementedScope and coverageSummary: 78 contract operations,
two known undeveloped device operations, nine explicitly reviewed mutation scopes, 67
remaining operation reviews. Existing auth/schema case inventories retained. These counts
do NOT establish complete operation acceptance or a project/QA completion percentage.
Full per-role, positive/negative/boundary, concurrency, fault, UI and security acceptance
still requires a granular applicable scenario denominator. All 74 scoped CC mappings retained.
No external service, no waiver, no release. Runtime evidence pending.

## Opt-in real Atlas and AWS provider acceptance (separate from routine QA)

New isolated provider runner: app/qa/provider-acceptance.mjs. Source-only candidate; cloud
acceptance NOT RUN. No cloud credentials embedded in repository, workflow, or evidence.
Rotate any credentials shared in chat or elsewhere. Set new secrets in an ignored
app/.env.provider locally or securely injected environment. Configure a dedicated Atlas
database user for carecircle_synthetic, narrow temporary IP allowlist, dedicated stage
bucket with versioning and all four Block Public Access settings, least privilege IAM
(or short-lived role credentials). ClamAV must actually listen on loopback port 3310
(or explicitly configured local port). Do not enable automatic vault cleanup or point
the runner at production. The stage, bucket and region are explicitly allowlisted.

From app/ after npm ci, with Node >=22.18 within major 22:
```bash
node --env-file=.env.provider qa/provider-acceptance.mjs
```

Required nonsecret settings in that ignored file: NODE_ENV=stage,
CARE_CIRCLE_STAGE=synthetic-atlas, QA_PROVIDER_ACCEPTANCE=CONFIRM_SYNTHETIC_CLOUD,
AWS_REGION=ap-south-1, VAULT_ENABLED=true, VAULT_BUCKET=carecircle-vault-assets-stage,
VAULT_CLAMD_PORT=3310, VAULT_CLEANUP_ENABLED=false. Supply rotated MONGO_URI
and AWS credentials privately; prefer short-lived AWS role credentials.
JWT secret is ephemeral when absent in this provider-only runner; no app tokens are issued.

Validates actual scanner, bucket safeguards, TLS Atlas connection/replica set, transaction
rollback, real presigned POST, validated immutable S3 object, exact version/SHA-256/size,
AES256 and unsigned-read denial, then majority-commits a matching proof record.
One unique synthetic record in qa_provider_acceptance and two unique staging/validated
keys per run; retains these for manual inspection, even if later checks fail.
No broad deletes, fixture seeding, app collection mutation, full QA override, or cloud
fault injection. Reports in ignored app/qa-results/provider-<uuid>/summary.json plus
verified-record.json and synthetic.png on successful commit. No secrets or signed forms
logged; failure reports identify the failing stage. The user can inspect Atlas and
S3 console using exact recorded ID/keys. Delete only those test records/object versions
when finished, or dismantle dedicated resources. Deleting an IAM user does not delete
S3 objects/versions or stop bucket charges. Actual provider charges depend on usage.

Existing Docker QA remains mandatory, including failure injection, load and destructive
recovery. This small provider probe does NOT establish full real-provider API/UI, IAM
policy or production acceptance. Future real API vault journeys require separate isolated
synthetic account/group fixtures and cloud-safe cleanup. No real patient data.

## Real-cloud destructive and failure testing extension

Requested direction: real Atlas/S3 as the cloud acceptance target for all applicable
scenarios, including destructive and fault testing. Do not substitute a cloud probe for
the existing full suite or report unported cases as passed. The opt-in provider runner
now accepts QA_PROVIDER_DESTRUCTIVE=CONFIRM_RUN_OWNED_DELETION in addition to the original
synthetic cloud confirmation. It creates a unique qa_fault_<run> collection with a
validator and tests real MongoDB error 121 after a preceding transactional write,
checks complete rollback, deletes/restores a run-owned record and checks a neighbor.
On actual AWS S3 it checks a missing staging object, checksum rejection for a deliberately
altered synthetic PNG, corrected upload, exact-version permanent deletion, and deletion
of all versions of ONLY the newly generated fault staging key. A separate retained
verified document must still be readable. No database drop, bucket deletion, arbitrary
key deletion, IAM policy change or cluster-wide disruption. Both scratch record IDs
and the generated S3 keys/versions can be inspected using the run report. The primary
proof remains retained. Failure resources may remain for manual inspection.

Provider permissions required for these extra cases include scoped collection creation
and writes, S3 ListBucket/ListBucketVersions, GetObject/GetObjectVersion, PutObject,
DeleteObjectVersion for disposable test keys. Do not use an account with production access.
Real Atlas primary election testing requires supported cluster tier and administrative
control; physical host pause/kill, provider outage, and application-wide transaction
fault matrix are not implemented by this runner. Port each existing case to a dedicated
run-owned environment, retaining its original assertion. Actual cloud acceptance remains
NOT RUN; rotate shared credentials including JWT signing secret. Supply new JWT_SECRET
privately in ignored .env.provider or secure secret manager; do not commit it.
Previous source preflight failed only QA_AUTOMATION.md formatting; corrected workflow
formats both touched app files before mandatory repository preflight.

## Durable checklist retry journal increment (synthetic staging only)

Adds one encrypted IndexedDB slot for an already-authorized online checklist request.
Persist exact key, expected version, assignment revision, target and original boolean/timestamp
before sending; Web Locks serialize journal operations across tabs. Bind to SHA-256 of account
and session identity; same-origin nonextractable AES-GCM key stored alongside ciphertext.
This is not platform-protected key custody, protection against XSS or stolen profile, nor
a general offline queue. No credentials, notes, cached snapshots, document bytes, or medication
commands persisted. After successful online session and group discovery, restore only an
authorized group request; no automatic replay. Seven-day expiry blocks retry pending explicit
review/discard. Server reauthorizes each replay; confirmed action or revoked scope removes
local entry; terminal conflict/validation needs review. Explicit discard never undoes a
server action. Other commands retain existing in-memory handling. Offline recipient header
locked, protected account/onboarding panels hidden. No new offline writes, SOS, read cache,
FIFO batch replay, dose overlays or multi-tab UI invalidation claim. CC-053 remains unmapped;
CC-026/074 scoped coverage extended. Three new unit cases; existing real desktop/mobile lost
response test now reloads before retry, inspects encrypted envelope and confirms deletion.
Expected 414 tests if full isolated QA passes. Base bcc4cd2 / c125033; existing regression
workflows not interrupted. No new dependency, cloud provider, release or real patient data.

## Hosted synthetic pilot reconciliation — 16 December 2026 IST

Audit status changes, with evidence in docs/07 (same date):

- A09 production deployment: remains Pending. A free, synthetic-data-only staging host now
  exists (Render web service plus Atlas M0, commit 8c23b99). It is not production readiness: no
  real-data approval, no Redis, no worker, no vault, no backups, sleeps when idle.
- Hosting configuration: new `server/hosting.mts` with unit tests. Covered: default loopback,
  hosted origin validation, port and proxy-hop validation, hosted/test-mode exclusion. Not
  covered by automated tests: the HTTP listener and cookie attributes in a hosted run, which were
  observed manually only.
- Reminder/outbox processing: the Mongo-based reconciler runs only as a separate process; it is
  not running in the hosted pilot, so reminders, missed-dose alerts and outbox publication are
  not processed there. Status unchanged: Partial.
- A02 BullMQ, A03 Socket.IO and Redis: deliberately disabled for the pilot (decision recorded
  16 December 2026); the existing code is retained for later releases.
- Branch consolidation: no coverage or traceability row changes. The 8 unmapped CC findings and
  CC-053 remain open.

## Pilot email verification — 16 December 2026 IST

Audit status changes, with detail in docs/07 (same date):

- A06: remains Partial. Covered by automated tests: identifier allowlist policy, provider
  configuration and request formats, failure mapping and log redaction, message escaping,
  generic responses with background delivery, daily send budget (unit), and code replacement,
  eligibility and concurrent budget reservation (isolated integration QA-ID-04), and the
  password-bound verification that blocks account pre-hijacking (QA-ID-01, mocked browser). Existing
  QA-ID-01 continues to cover verify, reset, single use, expiry and session revocation.
- Not covered: real provider delivery and inbox placement, sender authentication, bounces,
  contact-change re-verification, MFA recovery and SMS.
- Evidence: runs 49784131082 and 49784136240 on f39a8b7 passed (preflight, security scans,
  mocked browser). QA-ID-01 and QA-ID-04 are written but were not executed on this commit.
- No CC finding is closed by this increment; CC-053 and the 8 unmapped findings remain open.

## Resend code and caregiver relationship — 16 December 2026 IST

- A06: resend with a 60-second server-enforced cooldown is covered by unit, mocked browser and
  isolated integration (QA-ID-04, not executed) cases; runs 49796781633 and 49796785963 passed on
  80994c1. Status stays Partial.
- Membership: caregiver relationship removal is covered by group-rule unit cases and a mocked
  browser case. Existing business-journey QA still sends caregiver labels and remains valid
  because the server discards them.
- No CC finding is closed; CC-053 and the 8 unmapped findings remain open.

## Pilot vault without antivirus — 16 December 2026 IST

- A05: remains Partial. A synthetic-only `VAULT_SCANNER=none` policy is covered by unit tests
  (policy gating, NOT_SCANNED recording, visibility only under the pilot policy, signature
  rejection without scanning). Real hosted S3 upload and malware rejection are not covered under
  this policy; isolated ClamAV QA suites are unchanged and still scan.
- Evidence: runs 49806212480 and 49806218164 passed on 807601b.
- This is a documented deviation from document 04 (scan before promotion) for the synthetic
  pilot only. No CC finding is closed.

## Handover checklist draft and Save — 16 December 2026 IST

- Checklist mutations: batch save covered by unit, mocked browser and authored QA-EXIST-11
  (role, ownership, denied side effects and exact replay; not executed on this candidate).
  Runs 49808851844 and 49808858639 passed on e1d4928.
- A04 offline synchronization: local checklist drafts are a new browser-persisted state, scoped
  per account and cleared on sign-out; multi-tab draft coordination is not implemented (the last
  tab to tick writes the stored draft). Status stays Partial.

## Audit fields and soft delete — 16 December 2026 IST

- Data layer: every application query runs through the audited Mongoose layer. Pure rules are
  unit-tested; behaviour against MongoDB is covered only by the isolated or real integration
  suites (api, auth modules).
- Behaviour changes: deletes no longer remove data (privacy-request erasure, when implemented,
  must hard-delete deliberately); `updatedAt` now changes on every write; QA fixtures written
  natively without the fields still count as not deleted.
- Open: QA-VIS-01 baselines in `app/tooling/live-e2e/qa-foundation.spec.mjs-snapshots/`
  (sign-in and registration, desktop and mobile) predate the email verification copy. Review
  the `*-actual.png` images in the `carecircle-offline-qa` artifact and commit them as the new
  baselines; until then full regression reports this one known failure.

## Sort and filters on every list — 16 December 2026 IST

- Covered: unit rules for orders, enum and search parsing, cursor fingerprints, time-zone day
  ranges and local roster filtering; QA-API-04 against MongoDB; mocked browser inbox toolbar.
- Not covered by a dedicated browser case: the other nine toolbars share the same component and
  query builder. Old cursors issued before this release are rejected once (lists reload).

## Email notifications — 17 December 2026 IST

- Covered: rules (unit), preferences API and delivery pass against MongoDB with a fake mailer
  (QA-EXIST-12, QA-NOTIFY-01), mocked browser settings case.
- Not covered: real provider delivery and the hosted scheduled run (need the owner's `pilot`
  environment secrets); provider bounce/complaint handling; per-user digest frequency beyond the
  pass interval.


## Error boundary and unmatched routes — 19 December 2026 IST

- Covered: unit (`tests/http-errors.test.mjs`, 7 cases: envelope shape and request id, 404 for
  unmatched paths, 501 for `/devices`, client faults not logged, malformed JSON 400 not logged,
  unexpected error 503 logged with class/code/frames and without message or query string,
  503 `Fault` from a shape check logged with call site); local server smoke on Atlas (health,
  unknown path, both device operations, unauthenticated protected route, non-API path).
- Not covered: the new log line as seen in Render's log stream (deploy pending); no QA suite
  change was needed because none asserted the previous 503 for unmatched paths.
- Phase 0.4 (same day): `actions/checkout`, `actions/setup-node`, `actions/upload-artifact` v4 → v7
  in all seven workflows. Covered by the quality workflow on push (all three actions, `cache: npm`,
  artifact upload). Not covered until their next trigger: preflight, targeted, full, Phase 2,
  Redis review and pilot reconcile workflows.

## Key ring and secret rotation — 19 December 2026 IST

- Covered: unit (`tests/keys.test.mjs`: validation, per-purpose distinct deterministic keys,
  key ids and lookup, seal/unseal across rotation and after reseal, legacy three-part ciphertext,
  access token kid verification across rotation and rejection without kid, MAC verification
  across rotation and purpose binding; `tests/invite-crypto.test.mjs`: rotation, legacy
  ciphertext, bound-invite matching by key id and legacy hash; identity and privacy cursor cases
  on rings); dry-run reseal and a read-only legacy-ciphertext probe against the pilot database;
  local server token smoke.
- Not covered: the hosted deploy itself (manual on Render) and the one-time `npm run reseal`
  after it; QA suites edited mechanically (`fixtures`, `k6-run`, `integration`,
  `identity-lifecycle`) run on the next full regression; a real rotation (`JWT_SECRET_PREVIOUS`
  set on the host) has not been exercised end to end.
- Phase 0.3 and 0.5 (same day): QA-VIS-01 baselines replaced by the reviewed `*-actual.png` files
  from full regression 49878598997 (`c2e986e`; no auth-screen source changed since). Covered when
  the next full regression runs. Coverage gate ratcheted to 52 / 87 / 60 (measured 55.2 / 89.3 /
  61.4 with the key-ring tests); covered by the quality workflow on every push.

## Privacy request fulfilment — 19 December 2026 IST

- Covered: unit (`tests/privacy-fulfilment.test.mjs`: status transitions, 72-hour export
  window and readiness states on server and client, resolution kind per type, last-admin guard,
  export projection drops hash/secret/token/fence keys and never reads credential collections,
  `PrivacyRequest` DTO with resolution fields, `PrivacyExport` schema accepts free-form
  records and rejects extra keys, operator command parsing and e-mail masking;
  `tests/privacy-fulfilment-db.test.mjs`: soft delete end state across users, sessions, refresh
  tokens, MFA enrolments, challenges, invites, membership, group version, released task,
  assignment history, notifications, audit and outbox order and SYSTEM actor; last-admin refusal
  with no writes; archiving of an emptied circle; second admin unblocks; circle withdrawal and
  its refusals; export, rectify, review and reject paths; export contents, ownership filters,
  truncation at 1000 and absence of other members' addresses). End to end with the real server
  and CLI on a disposable MongoDB replica set (14 checks, listed in document 07). Contract check,
  typecheck, lint, Prettier, coverage gate.
- Not covered: the hosted pilot (deploy pending); browser test of the download button (mocked
  browser suite unchanged; the button appears only for a resolved export); concurrent operator
  commands on the same request (version-guarded updates fail the loser with
  `VERSION_CONFLICT`, not exercised live); QA suites run on the next full regression, including
  the corrected QA-AUTH-PENDING assertion (501 for `/devices`).

## Soft delete as the only delete — 19 December 2026 IST

- Covered: unit (`tests/db-indexes.test.mjs` 5 cases: creation, read-only verification, every
  unique index with `isDeleted: false`, non-unique indexes untouched, startup backfill of
  `isDeleted` on existing collections only with `createMissing`, replacement of a unique index
  in its pre-soft-delete definition, refusal of other differences and of migration in read-only
  mode; `tests/audit-fields.test.mjs` dated soft delete; `tests/privacy-fulfilment-db.test.mjs`
  deleted account hidden from reads); end to end on a disposable replica set (recorded in
  document 07): legacy index and legacy document migrated at startup, account deleted through a
  privacy request, same e-mail registers again.
- Not covered: the pilot database migration itself (runs at the first start of the deployed
  build); QA suites on the next full regression.

## Account security — 19 December 2026 IST

- Covered: unit (`tests/account-security.test.mjs`: recovery code format, uniqueness and
  entropy source, normalisation, hashing and refusal of malformed input; login, password and
  profile request schemas; recovery code and status responses; password and name form rules;
  recovery file text; open deletion request detection); mocked browser on desktop and mobile
  Chromium (recovery-code sign-in, Account security rename, codes, password change and deletion
  request); end to end with the real server on a disposable replica set (six flows recorded in
  document 07).
- Not covered: the hosted pilot (deploy pending); a real authenticator app scanning the
  replacement QR code (the end-to-end run computes codes from the stored secret); the QA identity
  suites, which run on the next full regression; concurrent use of the same recovery code from two
  browsers (the guarded `$pull` admits one, not exercised live).

## Recovery code at the confirmation prompt — 19 December 2026 IST

- Covered: unit (step-up request body takes exactly one of `code` or `recoveryCode`); mocked
  browser on desktop and mobile Chromium (recovery sign-in opens Account security with the
  replacement started and focused; the prompt toggles to a recovery code, shows the refusal
  message, then retries the blocked action); end to end with the real server on a disposable
  replica set (eight checks recorded in document 07).
- Not covered: the hosted pilot (deploy pending); QA identity suites on the next full regression.

## Offline read-only view (Phase 4a) — 19 December 2026 IST

- Covered: unit (`tests/offline-rules.test.mjs`: offline sections, 24-hour limit, sync age);
  mocked browser on desktop and mobile Chromium (AC-06 roster read-only with freshness, dose list
  read-only, other sections need a connection, reconnect reloads circles and snapshot).
- Not covered: live QA-OFFLINE-02 with the new expectation (next full regression); revoked access
  during the offline period is exercised by the existing reconnect logic but not by a new test.
- Added (Phase 4a fix): unit classification of connection failures; mocked browser test of a connection lost while the browser still reports online, and recovery through the health check. A real network drop on a phone is checked by hand.

## Offline dose queue (Phase 4b) — 19 December 2026 IST

- Covered: unit (`tests/dose-queue-rules.test.mjs`: entry validation, replay command, one entry per
  dose, ordering, expiry, failure classes, wording); mocked browser on desktop and mobile Chromium
  (AC-07 pending overlay, no duplicate actions, encrypted storage, replay, review and discard,
  storage failure); end to end on a disposable replica set with a real browser (replay accepted
  and refused against a concurrent update).
- Not covered: AC-05 revoked replay purge (4c); two tabs recording at once (Web Locks serialise
  writes, the other tab's overlay refreshes on its next load); offline period longer than the
  session lock followed by a new sign-in (covered by design, not by a test).

## Offline replay, revoked purge, account switch and tabs (Phase 4c) — 19 December 2026 IST

- Covered: unit (`tests/dose-queue-rules.test.mjs`: revoked and authenticator-needed refusal
  classes, counts-only notices and account question, current record wording); mocked browser on
  desktop and mobile Chromium (AC-05 refusal removes the entry unsent and clears the circle; a
  refused action shows the current record; another account's stored action is never sent and is
  kept on Cancel, deleted on confirmation; a second tab shows the pending action without a reload
  and the action is sent once).
- Not covered: revocation and a concurrent update against the real server (the server's 403 and
  409 paths are unchanged and covered by its own suites); the hosted pilot (deploy pending).
