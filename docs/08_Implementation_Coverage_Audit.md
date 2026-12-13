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
| production-foundation | [577680b](https://github.com/rushikesh619/care-circle/commit/577680bc6dfb40160c79a095458d14bad9750fab) | Promoted, Redis foundation scope verified |
| Last all-green QA checkpoint | [f5264ce](https://github.com/rushikesh619/care-circle/commit/f5264ceb3947a5a63a6fe2a0105fa6081cebbf48) | All four standard workflows passed; not promoted |
| QA expansion candidate | [ab2597e](https://github.com/rushikesh619/care-circle/commit/ab2597e035c98a12a5cc4044e88508a43d00b339) | Three standard workflows passed; full QA failed four test cases; not promoted |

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
refers to f5264ce. Expansion evidence refers to ab2597e; see section I for exact scoped results
and failures. Corrective source requires fresh verification.

| ID | Requirement | Verified baseline scope | Expansion scope and latest result | Remaining coverage / acceptance | Priority |
| --- | --- | --- | --- | --- | --- |
| QA-01 | Transaction failure injection | Dose rollback at four collections; vault rollback; exact retry | Checklist rollback at audit/outbox/idempotency writes passed | All critical mutations, commit/worker crashes and multi-node transactions | Critical |
| QA-02 | Expanded API integration tests | 48 expanded tests; 78 REST operations inventoried; selected GET response schemas, auth, pagination and isolation | Group edit and 65 schema cases passed; handover checklist step failed | All applicable methods, live response/errors and business rules per operation | Critical |
| QA-03 | Accessibility | Eight live browser cases pass in total; signed-out and caregiver screen axe/keyboard checks | Privacy intake passed; medication confirmation journey failed on both devices | Full role/screen/state coverage, focus, screen readers, reflow and manual WCAG 2.2 AA | High |
| QA-04 | Visual regression | Four reviewed signed-out desktop/mobile viewport comparisons passed | Baselines retained | Reviewed workspace, components, tablet, loading/empty/error/modal and theme references | High |
| QA-05 | All user journeys | Live login, registration navigation, caregiver workspace and existing functional cases | Handover lifecycle, persisted dose and privacy intake | Complete real browser mutations, vault upload/preview, invitations, consent, account recovery, offline/reconnect | High |
| QA-06 | Role-based authorization | Group/task isolation, assignment access, removal and expired sessions | Group edit role checks and handover authorization | Complete operation-by-role matrix including recipient, cross-group, revoked access and concurrent permission changes | Critical |
| QA-07 | Positive/negative/boundary scenarios | Invalid token/body, pagination/cursor and selected state/business rules | Actual input validator, simple schema field bounds/required/type/enum rejection | Complex conditional schemas, valid edge examples, all live API boundaries and decision tables | High |
| QA-08 | k6 integration | Authenticated snapshot smoke, 0% request error, p95 20.52 ms | Mixed smoke passed: 181 requests, 360 checks, p95 22.28 ms; resource samples and persistence checks | Execute mixed workload; calibrate realistic workloads and thresholds | High |
| QA-09 | Network failures | Mongo, Redis, S3, ClamAV disconnects, latency/timeouts and recovery | Bandwidth throttle passed; repeated reconnection assertion failed | Packet loss/reset, simultaneous service outage, browser/offline and provider failures | High |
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
| QA-INF-02 | Test inventory and traceability | Partial: 78 operations, 78 CC IDs inventoried; draft adds selected case mappings | Explicit acceptance evidence for each applicable case; inventory is not test coverage |
| QA-INF-03 | Static quality | Verified: contracts, syntax, ESLint, Prettier, TypeScript, build on f5264ce | Expansion preflight, quality and targeted workflows passed; functional corrections pending |
| QA-INF-04 | Unit and integration | Verified scoped suites | Increase measured domain/branch coverage; no artificial test counts |
| QA-INF-05 | API/event contract | Verified 78 REST operations and 1,000 schemas/reference checks | Full live request/response, AsyncAPI event behavior and compatibility |
| QA-INF-06 | Cross-browser/responsive | Verified 32 mocked browser tests and 8 live cases; desktop/mobile live | Real Firefox/WebKit journeys, tablet and broader device matrix |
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
| 4 | Performance and resilience | Partial: bounded and k6 smoke verified; expanded candidate and extended profile runs pending |
| 5 | Production acceptance | Pending; NO-GO |

### D. Latest successful exact-SHA evidence

Verified f5264ce on 14 December 2026 IST:
[preflight 49152169528](https://github.com/rushikesh619/care-circle/actions/runs/49152169528),
[quality 49152169572](https://github.com/rushikesh619/care-circle/actions/runs/49152169572),
[targeted 49152169448](https://github.com/rushikesh619/care-circle/actions/runs/49152169448),
[full QA 49152169580](https://github.com/rushikesh619/care-circle/actions/runs/49152169580).

| Suite | Passed | Failed |
| --- | ---: | ---: |
| Unit | 91 | 0 |
| Core integration | 11 | 0 |
| Mocked cross-browser | 32 | 0 |
| Live browser | 8 | 0 |
| Vault services | 6 | 0 |
| Vault HTTP | 5 | 0 |
| Vault faults | 5 | 0 |
| Mongo faults | 3 | 0 |
| Redis integration | 2 | 0 |
| Expanded API | 48 | 0 |
| Transaction and recovery | 5 | 0 |
| Total reported tests | 216 | 0 |

Totals reflect the reported suites, including nested tests where counted by the runner.
They are not a measure of requirement or line coverage. k6 and separate gates are excluded.
Smoke: 5 VUs / 30 seconds, zero HTTP request errors, p95 20.5172265 ms;
all configured thresholds passed. Existing unit coverage floors: lines 47%, branches 85%,
functions 60% for loaded modules, not whole-app production targets.

Expansion preparation [49152846979](https://github.com/rushikesh619/care-circle/actions/runs/49152846979)
initially failed formatting; subsequent [49153428247](https://github.com/rushikesh619/care-circle/actions/runs/49153428247)
passed pinned formatting and preflight. The synchronized expansion ab2597e passed three standard
workflows, but full QA failed four cases. Keep f5264ce as the last all-green checkpoint.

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
The QA expansion adds tests, not new application functionality. Core module evidence is
scoped to existing source and successful synthetic tests; no assertion that all feature
requirements are complete.

| ID | Module | Implementation scope | Feature status | QA / remaining acceptance |
| --- | --- | --- | --- | --- |
| APP-01 | Account identity | Synthetic registration, verification, login, logout, refresh, reset, TOTP MFA and step-up | Partial | Initial identity regression; real contact proof, secure production cookie/TLS, MFA recovery and complete abuse/race tests pending |
| APP-02 | Care circles and recipient profile | Create/edit, membership-scoped overview, recipient details, fictional emergency contacts | Partial | Snapshot and isolation verified; complete form, consent and profile journeys pending |
| APP-03 | Team and invitations | Invite creation/rotation, redemption/decision, role changes, removal, leave/admin transfer | Partial | Group and membership rules exist; full live lifecycle/race and last-admin acceptance pending |
| APP-04 | Authorization and consent | Group-scoped roles, authoritative session/membership checks, transaction fence, consent checks | Partial | Scoped RBAC and withdrawn-consent cases verified; complete role matrix and policy workflow pending |
| APP-05 | Handovers | Create/edit, assign/respond, checklist, notes, complete/correct/cancel, reminders intent | Partial | Initial checklist regression passed; expanded lifecycle failed at checklist after real creation; correction awaits QA |
| APP-06 | Medications | Regimen and schedule management, dose claim/release/ack/correct, PRN and recurrence rules | Partial | Scoped API ack/rollback passed; browser acknowledgement failed on both devices; confirmation handling correction awaits QA |
| APP-07 | Medical vault | Upload session, presigned upload, byte validation, scanning, versioned storage, private sharing, gateway content, archive/restore | Partial | Local storage/ClamAV/HTTP verified; real AWS, browser upload, secure PDF preview and retention acceptance pending |
| APP-08 | Timeline and emergency notes | Scoped history, source projections, event filters and fictional emergency coordination | Partial | Initial UI navigation and projection tests; privacy/history and all mutation journeys pending |
| APP-09 | Notifications and reminders | In-app inbox, read state, Mongo-based reconciliation and alert rules | Partial | Initial rules and UI; durable BullMQ jobs, external push and worker recovery pending |
| APP-10 | Real-time and synchronization | Mongo polling, snapshot/invalidation, transactional outbox | Partial | Scoped consistency checks; Socket.IO multi-node, reconnect ordering and revocation pending |
| APP-11 | Offline | Initial queue/sync and IndexedDB-related staging capability | Partial | Persistent restore, multi-tab, conflicts, privacy purge and expiry acceptance pending |
| APP-12 | Privacy requests | Authenticated request intake, listing and idempotency; no automatic erasure/export | Partial | Live browser intake passed on desktop/mobile; authorized staff fulfillment and approved retention/consent policy pending |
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
| A06 | Email/SMS verification | Partial; synthetic operator codes | Provider acceptance not run | Real delivery, contact proof, OTP expiry/replay, recovery and provider failure |
| A07 | External push | Pending delivery; inbox exists | Not run | Device/provider delivery, privacy, dedupe, retry and revocation |
| A08 | Privacy fulfillment | Partial; intake only | Partial | Staff authorization, export/deletion/withdrawal, retention, audit and policy |
| A09 | Production deployment/acceptance | Pending | Not run | Infra, monitoring, backup/restore, compliance, UAT, rollback and release approval |

App development is held until the agreed QA baseline is verified. Future feature increments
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
| 2026-12-14 | Reconcile synchronized expansion and prepare three consolidated corrections | ab2597e: 3/4 workflows; 290/294 tests; correction verification pending |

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
| QA-01/02, APP-05 | QA-BIZ-01 503 at checklist after actual task create/accept/note | Omit absent optional outcome from wire DTO, prevent new BSON null outcome, regression for legacy null, retain complete lifecycle and missing-checklist negative case | Proposed fix; exact CI pending |
| QA-09 | QA-NET-02 first post-reopen snapshot returned 503 | Require correct snapshot within 30-second synthetic recovery budget; validate fail-closed intermediate responses and log elapsed time for both cycles | Proposed fix; exact CI pending |
| QA-03/05, APP-06 | QA-UI-03 timed out awaiting ack on desktop/mobile; required confirmation auto-dismissed | Explicitly verify/accept confirmation; assert persisted TAKEN state after reload | Proposed fix; exact CI pending |

Do not classify these as fixed until exact candidate full QA passes. No application-level
failover or production DR acceptance claimed. Production remains unchanged.
