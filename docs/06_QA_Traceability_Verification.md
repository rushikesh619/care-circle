# CareCircle v2.2 — QA plan, audit traceability & verification

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

For current implementation priorities, separate feature/QA statuses and CI checkpoints, see the [consolidated roadmap](07_Implementation_QA_Roadmap.md). This document remains the authoritative 78-finding acceptance matrix.

## Entry and exit gates
Review the 78-finding matrix against the proposed business rules and approve decisions before production engineering. Each CC row is a required acceptance case; use test ID QA-CC-nnn. Link automated test path, fixture, expected result, actual evidence and defect ID in CI. No Critical/High issue waived without formal risk acceptance by architecture, QA, product and privacy owners. Never test with real patient data. All production tests currently NOT RUN; local model tests recorded separately.

## Test environments and methods
| Layer | Execution and required evidence |
|---|---|
| Contract | OpenAPI 3.1 validator + AsyncAPI 3 validator; generated clients; property-based DTO/enum/conditional tests; schema compatibility diff |
| Domain | Node test runner local model; production service unit tests per state-machine row, table-driven role checks |
| Integration | Real Mongo replica set, Redis/BullMQ, isolated S3 test bucket, Socket.IO multi-node, mock push provider; transaction rollback and index explain evidence |
| Concurrency | Barrier-controlled two independent sessions/worker processes; assert DB rows, versions, outbox and notifications after simultaneous mutation; repeat 100 times |
| Offline | Real browser PWA, IndexedDB, network disconnect, multiple tabs, app restart, session expiry, revoked member, partial failure, stale snapshots; inspect queue and cache |
| Security | Negative API and socket ACL matrix, IDOR/fuzz, session theft simulation, invite rate limits, unsafe file tests, log redaction, threat model and pentest |
| Performance | Synthetic 100-member group and 100 concurrent active users cohort, realistic history/dose windows; report p50/p95/p99, index scans, CPU, job lag |
| Recovery | Kill workers, Redis loss, S3 timeout, Mongo failover; restore backup and reconcile; verify RPO/RTO, no duplicate active slots |
| UX/accessibility | Mobile/desktop, keyboard focus, screen-reader status, text labels, unknown SOS data, stale/pending/confirmed state distinction |

## Critical invariant tests
For each operation, verify response and no unauthorized side effects: (1) group membership/source ownership, (2) no cross-group references, (3) one active slot per medication/instant, (4) at least one group admin, (5) state changes require valid versions and permitted transition, (6) durable outbox and audit in same transaction, (7) no unapproved clinical data through socket, timeline, notification, cache or logs. Test denied requests with correct, incorrect, revoked and missing credentials. Replay keys after revocation and with different payload. Verify no content leaks via error shape or search counts.

## Example adversarial cases
- Setup caregiver assigned to Task A only; private Doc X linked to Task A, shared Doc Y in Group B. Attempt direct view, list/search, timeline, task projection, socket events, upload commit, completion evidence. Expected: no private metadata unless permitted; all cross-group refs denied; caregiver's own private completion evidence permitted by explicit rule without read access.
- Setup two workers generate same 168h interval, then admin stops medication during generation and caregiver acknowledges existing dose. Expected: unique active slot, future unresolved cancelled, historical confirmation preserved, stale jobs superseded; no new authorization to send obsolete reminder after commit.
- Setup offline caregiver pending acknowledgment, revoke membership remotely, reconnect. Expected: cache purged and pending mutation rejected 403, dose unchanged, no clinical content retained in rejection log. Repeat with conflicting dose version (409) and network timeout after commit (idempotent replay).
- Setup single-use invite and two concurrent redemptions/approvals. Expected: exactly one approved membership, no duplicate, audit consistent. Last admin removal concurrent with transfer retains >=1 admin.
- S3 upload mismatch size/MIME/checksum, replace staging bytes between validation and commit, crash after immutable promotion. Expected: commit only validated immutable version, no orphan persists beyond cleanup SLO, no unauthorized object association.

## Release evidence
Required: approved specs and retention policy, schema migration/rollback tests, 78 CC case evidence, complete OpenAPI/AsyncAPI validation, browser integration suite, service failure and restore results, pen-test findings resolved, legal/privacy review, performance and accessibility results, runbooks and monitoring. Prototype evidence alone is insufficient.

## Offline regression gates (current baseline)
| ID | Scenario | Expected |
|---|---|---|
| REG-01 | Caregiver opens Team then goes offline | Same authorized roster; stale timestamp; no membership-changing controls |
| REG-02 | Mark dose taken/skipped offline and save queue | Pending overlay appears immediately; last confirmed status visible; duplicate dose actions suppressed |
| REG-03 | Reconnect after queued action | Pending cleared after server acceptance; confirmed status shown |
| REG-04 | Remote competing dose update | Canonical dose shown; rejected local action flagged for review |
| REG-05 | Discard queued action | Pending overlay disappears; confirmed state and eligible actions restored |
| REG-06 | Revocation while offline | No roster update until reconnect; then revoked group removed, rejected mutation scrubbed |
| REG-07 | IndexedDB write failure | No pending-success display; no action silently lost |

## Responsive and UX regression gates
| ID | Scenario | Expected |
|---|---|---|
| UI-01 | All seven screens at 1440/768/390/320 px | No horizontal overflow; usable navigation and CTAs |
| UI-02 | Keyboard navigation and modal forms | Visible focus, labelled fields, accessible validation and status |
| UI-03 | Switch between patients/roles | Correct context, clear stale modals, authorized data only |
| UI-04 | No roster snapshot or expired offline cache | Explicit unavailable or locked state, not empty team |
| UI-05 | Network/validation/storage errors | No false success, pending writes preserved as appropriate |
| UI-06 | SOS unknown data and offline view | Clear recipient, unknown values and freshness |

## Original 78-finding remediation matrix
Each CC identifier maps to the previous audit. **Specified** means the proposed document baseline addresses the finding; it does not mean production code exists or QA has passed. **Demo covered** means at least the core behavior is exercised by the local model, not all production scenarios. All 78 require production acceptance. Test details below are release gates, not executed backend results.

| Finding | Remediation | Revised source | Required acceptance test | Status |
|---|---|---|---|---|
| CC-001 | Missing endpoints and task notes | 01 §§2–7; 03 endpoints; OpenAPI | Trace all in-scope actions to route and schema; task note persists and emits invalidation | Specified |
| CC-002 | Global role | 01 §2; 02 memberships | Same user admin A and caregiver B sees separate permissions | Specified / demo covered |
| CC-003 | Automatic family access | 01 §3 | Create as family; only creator is member; other account denied | Specified / demo covered |
| CC-004 | Decline lifecycle | 01 §4 | Decline clears assignee and persists history; old version rejects | Specified / demo covered |
| CC-005 | Task state transitions | 01 §4; 02 §5 | Start only accepted tasks; overdue never overwrites terminal/assignment state | Specified |
| CC-006 | PRN | 01 §5; 03 medication routes | Ad hoc log without scheduled slot; no generated reminder; interval warning | Specified / demo covered |
| CC-007 | Schedule anchor/timezone | 01 §5; 02 schedules | Test fixed/interval across midnight and DST, no duplicates | Specified |
| CC-008 | Skip reason | 01 §5; 03 errors | Missing/blank skip reason 422, no mutation | Specified / demo covered |
| CC-009 | Sharing default | 01 §6; 04 §3 | Upload without sharing flag yields private, including completion attachment | Specified / demo covered |
| CC-010 | Recipient permissions | 01 §2 | Recipient can view private docs, cannot act on assignment; family can create | Specified / demo covered |
| CC-011 | Timeline taxonomy | 01 §6; 03 timeline | Onboard and complete errand, verify event types and filter | Specified |
| CC-012 | SOS structured fields | 01 §6; 02 group schema | Unknown/verified values and insurance fields serialize correctly | Specified |
| CC-013 | Data representations | 01 §1; 02 §1; OpenAPI | Contract checks ObjectId, date-only and UTC serialization, no display labels as dates | Specified |
| CC-014 | REST contract | 03; OpenAPI | Schema validate all paths, nulls, required fields and response/errors | Specified |
| CC-015 | Clinical summary provenance | 01 §1/§6 | Summary source shown, no generated lab interpretation | Specified |
| CC-016 | Private document broadcast | 03 real-time; 04 §2 | Capture caregiver socket while private upload; no resource event or metadata | Specified |
| CC-017 | Reconnect recovery | 03 real-time; 04 §4 | Disconnect across mutation, reconnect, snapshot authoritative before replay | Specified |
| CC-018 | Event envelope | 03; AsyncAPI | All event samples validate; groupId/version/UUID required | Specified |
| CC-019 | Out-of-order events | 03 real-time | Deliver newer then older invalidation, UI never regresses | Specified |
| CC-020 | Missing events | 03 catalog; AsyncAPI | Every mutation maps to event/invalidation and refreshes affected screen | Specified |
| CC-021 | Transactional outbox | 02 §4–5 | Kill process before and after commit/publish; no lost state, duplicates harmless | Specified |
| CC-022 | Offline idempotency | 02 §4; 04 §4 | Replay same key same payload once; different payload 409 | Specified |
| CC-023 | Client LWW | 01 §7; 02 §4 | Clock manipulated, stale checklist version rejected | Specified |
| CC-024 | Missed alert audience | 01 §5; 03 | Only A/F receive missed alert, caregiver no notification | Specified / demo covered |
| CC-025 | Notification contract | 02 notifications; 03; 04 | Push/inbox dedupe, revoked recipient cannot fetch | Specified |
| CC-026 | False offline sync | 04 §4; prototype queue | Persist full mutation; no ack on timeout; inspect sync status | Specified |
| CC-027 | Dose uniqueness | 02 §3/§5 | Overlap generation and concurrent upsert yields single active slot | Specified / demo covered |
| CC-028 | Cross-group refs | 01 §2; 02 §1/§4 | All cross-group document/task/medication links rejected | Specified / demo covered |
| CC-029 | Unbounded membership | 01 §1; 02 memberships | At configured cap reject further redemption without corrupting counts | Specified |
| CC-030 | Duplicate memberships | 02 indexes; 01 §3 | Redeem multiple invites concurrently for same user, single active member | Specified |
| CC-031 | Index coverage | 02 §3 | Explain high-frequency filters and compare p95 at target load | Specified |
| CC-032 | Archive retention | 01 §6; 02 §5 | Fake clock 30d; purge bytes, preserve allowed audit; restore race | Specified |
| CC-033 | Med audit fields | 02 medications/logs/revisions | Edit/stop and correct dose; immutable historical snapshots retained | Specified |
| CC-034 | Audit immutability | 04 §2; 02 audit | App writer cannot update/delete audit; unauthorized read denied | Specified |
| CC-035 | Phone identity uniqueness | 04 §1; 02 users | Duplicate normalized verified phone rejected; phone-only allowed | Specified |
| CC-036 | Runtime validation | 02 §1–2; OpenAPI | Invalid enums/negative interval/unknown fields rejected at API and DB | Specified |
| CC-037 | Orphan policy | 01 §§3/6; 02 §2 | Remove assignee, archive linked doc, stop medication; historical references safe | Specified |
| CC-038 | Pagination and search | 02 §3; 03 | Same timestamp pagination no duplicates; visibility filtered before count | Specified |
| CC-039 | Infrastructure models | 02 §2 | Schema/index/migration tests for outbox, idempotency, uploads, jobs, notifications | Specified |
| CC-040 | Concurrent ack | 01 §5; 02 §4 | Two distinct acknowledgments race; one succeeds, other 409 | Specified / demo covered |
| CC-041 | Missed worker race | 01 §5; 02 §5 | Race worker and ack; canonical state correct, obsolete alert resolves | Specified |
| CC-042 | Reminder failure | 01 §5; 02 §5 | Fail reminder, advance 45 min; unresolved dose becomes MISSED | Specified / demo covered |
| CC-043 | Stop medication race | 01 §5; 02 §5 | Stop during recurrence and worker processing; no new valid reminder after boundary | Specified / demo covered |
| CC-044 | Stale assignee | 01 §4; 02 §4 | Reassign while old acceptance/completion arrives; rejected | Specified |
| CC-045 | Stale SLA jobs | 01 §4; 02 §5 | Job with old assignment/schedule version superseded; urgent assignment escalates now | Specified |
| CC-046 | Orphan responsibilities | 01 §3; 02 §4 | Remove caregiver; open tasks unassigned and old jobs superseded | Specified / demo covered |
| CC-047 | Invite concurrent use | 01 §3; 02 §4 | Two approvals single use; only one active membership | Specified |
| CC-048 | TTL 410 | 01 §3; 02 invites | Expire invite, 410 throughout tombstone retention; eventual 404 | Specified |
| CC-049 | Last admin | 01 §3; 02 §4 | Concurrent removals leave >=1 admin | Specified / demo covered |
| CC-050 | Completion validity | 01 §4; 02 §4 | Missing/archived/wrong-group/wrong-assignment doc rejected; valid reason allowed | Specified |
| CC-051 | S3 orphan/retry | 04 §3; 02 uploads | Crash after upload/after commit; same session recovers or cleanup | Specified |
| CC-052 | Correction mechanism | 01 §§4–5; 02 history | Correct task/dose with reason; preserve previous record and alert resolution | Specified |
| CC-053 | Partial sync | 04 §4 | Mixed success/conflict/timeout queue; preserve failed and dependency-blocked items | Specified |
| CC-054 | Dependency failure | 04 §5 | Inject Redis/Mongo/S3/push/socket faults; no false success | Specified |
| CC-055 | Disaster recovery | 02 §6; 04 §5 | Restore staging DB and rebuild jobs without duplicate slots | Specified |
| CC-056 | Fabricated medical defaults | 01 §§3/6; prototype | Omit DOB/blood group/contact; unknown, no invented values | Specified |
| CC-057 | Offline SOS freshness | 01 §6–7; 04 §4 | Offline displays stale time, lock after policy expiry | Specified |
| CC-058 | Prototype integration | README; prototype tests; QA plan | Demo label visible, run real integration tests before release | Specified |
| CC-059 | Caregiver task visibility | 01 §2; 03 | Assigned-only task list/direct reads/counts/events | Specified / demo covered |
| CC-060 | Linked document leak | 01 §2/§6; 04 §2 | Restricted linked doc omitted from bundle metadata | Specified / demo covered |
| CC-061 | Timeline privacy | 01 §6; 03 | Private/archived source invisible to caregiver timeline and events | Specified / demo covered |
| CC-062 | Group switcher | 01 §2–3; prototype | User sees only current memberships; revoked group removed | Specified / demo covered |
| CC-063 | Checklist/upload permission | 01 §2/§4/§6 | Unassigned or pending caregiver cannot edit/upload; linked authorized task works | Specified / demo covered |
| CC-064 | Assignee authorization | 01 §2/§4 | Admin cannot accept on behalf of assignee; recipient denied | Specified / demo covered |
| CC-065 | RBAC cache race | 02 §4; 04 §2 | Interleave cache refill/revocation; new decisions deny; write fence conflict | Specified |
| CC-066 | Socket expiry | 03; 04 §1 | Expired/revoked session disconnected across nodes | Specified |
| CC-067 | Logout access token | 04 §1 | Copied bearer after logout rejected, other session unaffected | Specified |
| CC-068 | Concurrent refresh | 04 §1 | Multi-tab rotation returns 409 grace without new secret; reuse outside revokes | Specified |
| CC-069 | Invite entropy | 04 §2; 02 invites | Random 32 bytes, hash only, rate-limit attempts | Specified |
| CC-070 | Invite secret listing | 03; 04 §2 | Nonadmin denied; admin list excludes raw/hash token | Specified / demo covered |
| CC-071 | S3 cross-group key | 04 §3 | Commit different user/group upload session rejected | Specified |
| CC-072 | Actual file validation | 04 §3 | Oversize, MIME spoof, malware, changed object version quarantined/rejected | Specified |
| CC-073 | URL residual access | 04 §3; 03 | No presigned GET; new gateway request after revoke denied | Specified |
| CC-074 | Offline privacy | 04 §4 | Account switch/revoked access purges partition; expire session; note offline limits | Specified |
| CC-075 | Logs and push | 04 §2 | Inject PHI/token into input; verify telemetry and push redaction | Specified |
| CC-076 | Consent governance | 01 §3; 04 §2 | Consent missing blocks create, withdrawal locks access, verified data request processed | Specified |
| CC-077 | Identity abuse/recovery | 04 §1; 03 | Throttle login/reset, verify contact, MFA for admin, generic responses | Specified |
| CC-078 | Security baseline | 02 §6; 04 §5 | Verify TLS, encryption, least privilege, key rotation, CSP, scans and backup access | Specified |


## Verification, limitations and decisions
### Previously executed checks (recorded evidence)
- All 78 audit IDs mapped to a proposed remediation and required acceptance test. These are design-level dispositions, not verified production closure.
- Node 22 local model suite: **16 passed, 0 failed** (see ../qa/domain_test_results.txt). Covers cross-group roles, privacy projections, unknown profile defaults, assigned handover and completion gate, cross-group links, atomic simulated dose competition, idempotent retry, skipped-dose reason, overlapping recurrence, stopped regimen, missed alert recipients, membership removal, last-admin guard, invites, private upload, PRN warning.
- TSX transpilation using locally installed TypeScript: passed. No full npm dependency installation/build or full type-check executed.
- JSON syntax and internal `$ref` resolution: passed on OpenAPI/AsyncAPI. Full standards validators and generated-client compatibility tests not run. Business rules in docs supplement runtime schema conditionals.
- Chromium smoke test via inline HTML in sandbox: dashboard render, accessible group switcher, caregiver document isolation, assigned task isolation, handover acceptance passed; no JS errors in these flows. Browser navigation to file/local HTTP was blocked by sandbox policy; IndexedDB was unavailable in inline page, correctly reported as unavailable and offline writes disabled. Full browser offline/secure-context integration not verified here.

### Prototype fidelity and limitations
The prototype is a local in-process model, not a real server or security boundary. All fixture state is visible to browser developer tools. It uses synthetic data only, demo identity switching instead of password login, and simulated commands instead of actual HTTP/Socket.IO. A single process serializes commands; this does not prove distributed transactions, real MongoDB uniqueness or worker concurrency. Metadata-only uploads do not touch S3 or verify bytes. No push provider, real file download, auth, MFA, legal consent verification, encryption, service worker, durable outbox, full cache persistence, retention worker or real distributed scheduler. Fixed-time recurrence demo supports IST only; production IANA/DST rules are specified. Scheduler runs on explicit control. Some production workflows are represented only in specs/contracts (e.g., data requests, emergency contact replacement, admin transfer, notification read, full paginated history, direct file streaming). Queue persistence is implemented using IndexedDB but full reload/account-lock policy and multi-tab synchronization require production integration. Reload resets in-memory server, so recovered queued entries require manual review. The standalone preview embeds legacy React solely for isolated demo portability; React source uses separate dependencies. Do not deploy either artifact as-is.

### Product/architecture decisions proposed without explicit owner approval
- Retain modular monolith; choose Express; MongoDB replica set; authoritative membership checks with group transaction fence (benchmark contention).
- API v2 and minimal per-user invalidation/snapshot protocol rather than replayable clinical events; authenticated file gateway replaces direct presigned GET.
- Assignment/execution split with computed overdue; no admin acceptance override; role/ownership clarified; checklist completion exception explicit.
- Dose reminder delivery separate from adherence; missed means unconfirmed; CAS and corrections; optional claim, no clinical guarantee; PRN interval warning is sourced from recorded instructions.
- Bounded group/array limits, normalized memberships, one linked recipient; hashed invitation tokens, verified target or admin approval. Demo all invitations require approval.
- Unknown medical values are explicit; no invented defaults. Proposed NFR targets, retention periods, MFA and offline lock behavior require product/legal/security approval; health/audit/backup retention not finalized. These decisions may change after stakeholder review.

### Production gate
No-Go until approved design decisions, actual backend integration, schema migration and validators, authorization tests, 78 acceptance cases, full browser offline suite, load testing, disaster recovery, legal/privacy review, and security testing have passed. No external infrastructure or patient records were accessed.

### Offline regression verification (v2.1)
TSX transpilation passed; 16 domain tests passed, including cached roster projection and scoped pending dose presentation. Chromium inline HTML with test-only mocked queue storage passed caregiver roster offline/read-only, pending Taken UI and duplicate CTA suppression, reconnect confirmation, pending Skipped and competing remote update rejection. Native IndexedDB integration remains unverified in this sandbox; no production server involved.

### Latest recorded v2.2 regression results
- 16/16 domain tests passed, 0 failures (prior execution record retained).
- Four offline browser scenarios passed using mocked queue storage; seven screens checked at each of four viewport sizes without horizontal overflow.
- Native IndexedDB integration, production API/S3/Socket.IO/BullMQ, full standards validators, load/security/accessibility tests remain unverified.
- This documentation consolidation does not constitute fresh execution of the earlier browser tests. See [domain test output](../qa/domain_test_results.txt) and [browser regression output](../qa/browser_regression_results.txt).

### Consolidation decisions and unresolved policy
Original v1 endpoints, embedded membership, direct group broadcasts, client-clock LWW and direct presigned views are superseded by the v2 contracts. No API behavior change is introduced. Proposed policy decisions include group limits, 15 MiB interpretation of the old 15 MB limit, 30-day archive/invite retention, 7-day queue, offline lock timeout, admin MFA, consent model, availability targets and authorized archive/sharing rules. They require product/security/privacy approval. Direct denial semantics must preserve the existing API's no-existence-disclosure rule; known revoked-group replay is 403. Any mismatch between prose and machine contracts remains a release blocker. The final logo is not selected.

## Production-foundation increment — release remains NO-GO
The prototype's 78 findings remain design-addressed and historical prototype evidence is preserved; none are certified as production-closed. New staging code is linked below. The following table records candidate implementation evidence, not passing tests. All other CC cases remain required and NOT RUN in production.

| CC IDs | New implementation location | Remaining evidence |
|---|---|---|
| CC-002, 059, 064 | `app/server/index.mjs`, `rules.mjs`, `app/tests/rules.test.mjs` | Real multi-group negative ACL and assignment tests |
| CC-008, 040 | `app/server/rules.mjs`, dose ack transaction | Mongo barrier races, complete state and alert history |
| CC-021, 022, 023, 065 | `app/server/index.mjs`, `db.mjs` | Transaction rollback, outbox delivery, revocation and retry races |
| CC-013, 014, 036 | `app/server/contracts.mjs` | Full standards validators, DTO conformance, DB validators |
| CC-027 | `app/server/db.mjs` partial unique index | Actual concurrent schedule generation |
| CC-056, 062 | `app/src/main.tsx`, scoped group reads | Native browser integration and cross-group cache tests |
| CC-026, 053, 074 | in-memory unconfirmed retry; offline views locked | Durable IndexedDB, multi-tab and restart replay not implemented |

No new Node test, dependency install/build, replica set integration, browser test, security scan or production QA was executed during this repository editing session. Historical 16/16 results are not new evidence. New tests are authored but unexecuted. Review app/README.md, run the tests and obtain approval before extending the staging system. Retention, privacy, actual authentication, vault, notification workers, recovery, load, accessibility and all 78 production acceptance cases remain release blockers.

### Atlas migration increment
Configuration unit tests are authored in `app/tests/config.test.mjs`: fixed synthetic database, Atlas hostname, TLS and majority writes, invalid URI/unsafe option rejection and redacted errors. Live Atlas authentication, index creation, transaction/rollback/concurrency tests, backup/restore and network access restrictions remain NOT RUN. CC-021/022/027/031/039/040/054/055/065/078 production acceptance remains open. No real data migration is included.

### Identity increment verification
Owner reported previous Atlas seed/application working, not a full integration suite. Added `app/tests/identity.test.mjs` for synthetic identifiers, salted password hashes, RFC TOTP vector, replay guard and encryption. New route/browser tests and live verification are NOT RUN. CC-003, 035, 067, 068, 076, 077 and 078 remain open for production; verify duplicate registration, challenge expiry/replay, concurrent refresh/reuse, revoked sessions, MFA enrollment/login/replay, creator-only group access, group idempotency, cookie origin and absence of secrets. No new production audit closures.

### MFA QR increment
Owner reported manual MFA working. Added `app/tests/mfa-qr.test.mjs` with a public fixture that rasterizes the SVG module path, checks the four-module quiet zone and decodes it back to the exact otpauth URI, plus invalid-input checks. New tests and browser/device scan verification are NOT RUN in the editing environment because npm registry access is unavailable. Required manual regression: scan a pending enrollment, confirm the authenticator code, check the QR disappears, verify manual fallback and no external QR requests. No new production audit closure.

### Group and team increment
Candidate code `app/server/groups.mjs`, `group-rules.mjs`, `app/src/Groups.tsx` and `app/tests/group-rules.test.mjs` covers portions of CC-002/003/012/022/028/029/030/037/046/047/048/049/062/065/069/070/076. Unit test cases cover last-admin, recipient uniqueness, cap, derived expiration and synthetic contact validation. All new tests are authored, not run; live tests must prove bound recipient mismatch, expiry/revocation, concurrent single-use and approvals, role isolation, repeated same-user redemption, group/member versions, idempotent retry, last-admin race, assignment cleanup rollback, contact validation and secret-free listings. No production acceptance cases closed; no new browser or Atlas evidence.

### Eight owner-reported UX issues (candidate fixes)
1. Lost invite code: rotate and prove old token fails, usage/expiry/pending requests unchanged; replay cannot return secret.
2. MFA freshness: show step-up modal, reject invalid/replayed code, retry original key only after confirmation; expired access refreshes once, expired/revoked refresh returns to login. Cancel leaves request unsubmitted.
3. Join navigation: switch to Handovers/Team/Overview and verify form closes.
4. Admin pending join request: name, verified synthetic email and account ID visible only to admin; roster and applicant responses unchanged.
5. Consent checkbox alignment: verify at 320/390/768/1440 widths.
6. Two-profile revocation: remove selected family member, focus member window, verify old data cleared, remaining circle selected without relogin; no remaining circle -> onboarding.
7–8. Scroll down, trigger validation error and confirmed mutation; verify fixed dismissible accessible error/success toast, no success on failure.
Added dependency-free session-rules unit tests for selection, session identity and error classification. Three dependency-free session-rules tests passed on Node 22.16.0 in an isolated container using copies of the committed source and test file (3 passed, 0 failed). Full dependency install, TypeScript build, live browser/Atlas and endpoint regression NOT RUN by editor. No production audit closures.

### Authentication layout regression (owner report)
Candidate fix in `app/src/main.tsx` and `styles.css`: separate public layout, no workspace navigation/recipient selector during login, registration, verification or restoration. Test at desktop and mobile widths; check failed login, invalid fixture token, successful login, valid cookie restoration, logout and expired/revoked session. Confirm no protected controls are present in guest DOM (not merely disabled) and normal signed-in navigation/toasts remain functional. Browser regression and build NOT RUN by editor; no production closure claimed.

### Seven owner-reported onboarding/SOS/invite corrections
Test initial verify -> join/create options -> MFA/create or join without MFA -> workspace, then logout/login without MFA; MFA-enrolled login still prompts and rejects invalid code. Test pending invitation creator reveal across logout/reload, same original code works, other admin denied, expired/revoked/exhausted denied, legacy hash-only behavior, one displayed code. Test allergies/conditions null vs empty vs list; saved contact attestation timestamp and reset after phone/name/category changes; unauthorized writes denied. Check logo/favicon and responsive layout. Added invite crypto and contact confirmation unit tests, authored not run; live Atlas/browser regression pending. No production audit closure.

Legacy compatibility: a known valid original code can be encrypted without rotation; verify wrong code, other administrator, expiry and reuse rejection; original code must still redeem after the operation. Browser and Atlas verification pending.

### Core workflow regression increment
Authored schedule unit tests (fixed local time, UTC interval, PRN, DST gap/overlap). No executed build/unit/live Atlas evidence from editor. Verify create/edit/assign/reassign/decline/accept with exact owner and version, caregiver isolation, checklist and note history, completion reason requirements, cancellation, outcome revisions, invalid vault link, stale idempotency and membership removal. Verify regimen edit/stop and history preservation, unique future slots, claim expiry and conflict, PRN warning, correction audit, worker rolling horizon and missed status under repeated/concurrent passes. Verify source-filtered timeline/audit, emergency note, cross-group cursor rejection and Sync retry. No new production audit closures.

Inbox regression pending: own vs other member notification IDs, cross-group cursor/ownership, removed membership, reassigned caregiver task, manager missed-dose visibility, mark-read idempotency and resolved-state preservation. No build/live tests executed; no production closure.

### Timeline and sidebar regression (owner report)
Three dependency-free timeline presentation tests passed (3 passed, 0 failed) on Node 22.16.0 using isolated copies of the committed helper and test source: historical outcome projection, allowlisted medication fields and legacy member detail fallback. Database revision lookup and authorization remain integration-test requirements. Verify completion then correction preserves separate original outcome; regimen edit/stop preserve earlier snapshots; actor/member identity is group-linked; cross-group and reassigned caregiver source denied; no document metadata leaks; empty/filtered/paginated timeline and manager-only audit. Verify 1440x900, 1280x500, 1024x320, 390x844 and keyboard tab reachability of Sync/Notifications with sidebar scrolling independent of main content. Browser, build and live Atlas tests not run. No production audit closure.

### Vault regression increment
Five vault rule tests passed in an isolated Node 22.16.0 environment using copied relevant rule/helper/test source: caregiver visibility, archive ownership, assignment binding, size/hash/signature and current-assignment evidence. Full project build, AWS SDK install, live S3/ClamAV/Atlas and browser tests NOT RUN (container cannot resolve GitHub). Verify signed policy expiry/tampering, malicious file and scanner outage, exact version, upload retry/duplicates/cross-group, assignment change mid-upload, private evidence and list/content/timeline isolation, archive/restore/purge/legal hold, cleanup retry, task/regimen links and revocation. No production audit closure; parsing/preview and infrastructure acceptance open.

### Engineering quality gate
Added ES2024 ESLint flat config, type-aware TypeScript/React Hooks/accessibility checks, Prettier, staged hook and strict validation commands. Added runtime shape validation of auth/session/MFA and group-create success responses based on existing REST contract. No new production audit closure. Local GitHub/npm DNS is unavailable, but GitHub Actions executed actual validation.

Three focused authentication-boundary tests added in app/tests/auth-types.test.mjs. Tests check optional MFA state, malformed auth replies, enrollment and group creation IDs. All three passed locally (Node 22.16.0, TypeScript 5.8.3, copied files verified against committed blob hashes) and in CI.

CI evidence: run 48290448520 at 0dc22e3 passed dependency installation, 41 JS syntax checks, strict TypeScript, 54/54 unit tests, and Vite build; ESLint 496 frontend errors, Prettier not yet clean. Run 48291353050 reformatted exact pre-format source twice with npm ci, passed Prettier and 54/54 tests, and emitted Git hashes for the five repair files; these hashes were verified before committing. The earlier transfer damaged a synthetic fixture URI and README due to log redaction, now repaired. Temporary format workflows removed from branch. Remaining ESLint failures are release blockers. No live Atlas/S3/ClamAV, browser or production audit closure.

### Type-safety remediation evidence
GitHub Actions run 48297403837 passed all migration checks (56 tests), and run 48298509174 passed the committed lockfile install, API contract drift check, ESLint with zero errors, Prettier, strict frontend and migrated backend TypeScript, 58/58 tests, and Vite build. The latter run reported one failure in Node --check for a standalone .mts file; the checker was subsequently updated to strip erasable TypeScript first. No rule suppression or bulk any/ts-nocheck added. Contract and formatting exports were hash-verified before commit. At that checkpoint, 15 of 24 server implementation modules were strict TypeScript; the nine outstanding route/service modules were `auth.mjs`, `care-service.mjs`, `groups.mjs`, `handovers.mjs`, `history.mjs`, `index.mjs`, `medications.mjs`, `notifications.mjs`, and `vault.mjs`. No live integration, Windows hooks, browser testing or production audit closure is claimed.

### Completed backend TypeScript migration

All nine outstanding route/service implementations are now strict `.mts` modules, bringing migration coverage to 24/24 original server implementations. Existing `.mjs` entry points forward to the TypeScript implementations. GitHub Actions run 48314558070 passed lockfile installation, ESLint, strict frontend/backend compilation, formatting and contract drift checks, 60/60 tests and Vite build. Two added smoke tests check route mounting and HTTP rejection of invalid registration requests. These tests do not establish live persistence, storage/scanner, browser, Windows hook or production acceptance evidence. No acceptance case is closed solely by this migration.

## Development QA automation increment

The application includes Node watch/coverage, local Swagger contract checks, a read-only live API smoke command and a Playwright suite using intercepted synthetic API responses at desktop and mobile viewports. The GitHub quality workflow includes a separate browser job with failure artifacts. See ../app/DEVELOPMENT.md. Mocked browser results do not close live identity, Atlas, S3/ClamAV, offline, authorization concurrency or production acceptance gates. The existing 78-finding traceability matrix remains authoritative.

Handover alert regression unit tests cover SLA boundaries, reminder eligibility and downtime, terminal/overdue semantics, revision dedupe keys and current audience checks. Live competing worker, reassignment/revocation and transaction rollback tests remain required for CC-045 and related release gates.

## Medication reminders and synthetic password recovery

The local worker creates a generic inbox reminder for active scheduled doses from the scheduled instant until the 45-minute unconfirmed deadline. It checks the current regimen revision and group membership, records the reminder in the same transaction as the inbox/audit/outbox intent, and never marks the dose taken. SENT means inbox creation only in staging, not external delivery. Obsolete reminders are hidden at read time. Missed alerts retain their separate deadline and manager-only audience. The reminder audience is all current care-circle roles; no push or clinical instruction is sent.

Forgot test password uses the existing password-reset API contract. Request is generic and rate-limited; no email is sent. The local operator may issue a short-lived code for a verified synthetic account with `node --env-file=.env server/issue-verification.mjs qa@example.test --reset`. Confirm consumes the purpose-bound code once, changes the password, revokes sessions and refresh tokens and retains confirmed MFA. Never share codes or real credentials. Real contact proof, MFA recovery, live transaction tests and production acceptance remain pending.

Privacy request intake is available from Account security and first-circle onboarding. The existing three privacy endpoints validate the contract, require current sessions, bind reads to the requesting account, support signed cursor pagination and deduplicate creation by request key. Requests optionally reference a currently authorized circle. Intake is not fulfillment: all new requests are PENDING, and no user API automatically erases/exports data, approves withdrawal or changes access. Staff review and approved retention/withdrawal procedures remain pending.

Raster preview unit tests exercise allowed image dimensions, unsupported media, malformed headers, truncation and size limits. The preview uses the existing source-authorized content gateway and remains synthetic-only. Full adversarial parser, live S3/ClamAV and revocation acceptance tests remain open.

Outbox refresh increment adds unit coverage for source audience rules, opaque revision validation and bounded retries. The source-authorized Mongo signal transaction and 5-second polling endpoint are a staging transport; competing workers, source revocation, recovery and load acceptance still require live integration tests. Socket.IO and Redis/BullMQ gates remain open.

## Full synthetic QA framework increment

Added disposable replica-set integration, real HTTP and live browser cases, bounded authenticated load, contract schema/reference checks, dependency audit and focused committed-secret patterns, cross-browser mocked regression and consolidated evidence. See ../app/QA_AUTOMATION.md. These initial cases do not close the 78-finding matrix; external services, full adversarial authorization coverage, multi-node recovery, accessibility certification and production acceptance remain open.

First full isolated CI evidence (run 49112222239, commit d9b796f): 80 unit tests, 32 mocked cross-browser tests and 8 real MongoDB/HTTP integration tests passed. The 100-request, concurrency-10 sample observed p50 44 ms, p95 68 ms, p99 72 ms and zero errors. The two real-browser checks failed because the controlled checklist was checked before the server-confirmed state updated; the regression now waits for the actual PATCH response, persisted state and rendered check state. Dependency audits reported high/critical findings and remain blocking. This is not full production acceptance; the measured sample does not prove the production concurrency target. Follow-up CI must verify the revised browser tests and coverage floors.

Phase 1 adds Gitleaks history/tree detection, Semgrep CE targeted source policy, Trivy filesystem and QA image vulnerability scans, and ZAP passive isolated DAST. Scanner failures and findings block the full QA command. Full authenticated DAST, manual penetration assessment, production container review and later phases remain open.

Phase 1 failed run 49119336566: all 80 unit tests, 32 mocked browser tests, npm audits and Semgrep passed; Gitleaks identified three confirmed fictional examples and Trivy found vulnerable components in the pinned QA image. A root-owned Trivy cache blocked further testing. The remediation isolates scanner caches, scopes exact false-positive fingerprints, builds a non-root patched QA MongoDB image and scans its actual archive before integration. Final CI evidence is required.

Run 49121155374 passed 80 unit, 32 cross-browser, 10 integration and 2 live browser tests;
Gitleaks, Semgrep, Trivy and npm audits passed. Only passive ZAP warnings blocked the run.
Restrictive browser headers and explicit 404 responses address actionable findings; a scoped
review policy preserves evidence and rejects unknown alerts. Added header and policy regression tests.

Phase 2 increment 1: isolated S3Mock and actual ClamAV integration, object storage pipeline
regression, private-bucket guard cases, and JUnit evidence in qa:full. No real AWS credentials or
vault enablement in QA. Emulator limitations and live AWS acceptance are explicit. HTTP vault,
network failure injection, expanded API/domain transactions and external-image security review
remain open; CI execution must verify the new suite.

Phase 2 follow-up: S3Mock 4.12.4 and 5.2.3 both failed the mandatory exact-version
HEAD assertion after successful version-list deletion. Moto 5.2.5 is the replacement
local test candidate; GET rejection and newer-version retrieval are additional assertions.
The full run 49124005784 otherwise passed 88 unit, 32 cross-browser, 11 integration,
2 live browser, all security checks and five of six storage tests. Formatting also failed
in one file; it has been corrected from verified formatter output.

Phase 2 HTTP increment: run-bound local vault opt-in, pinned Moto, real API presign/multipart/scan/
commit/content/sharing/archive/restore flows, idempotency, negative cases and persisted state checks.
Full CI evidence required. Real browser upload, AWS enforcement and network-failure suites remain open.

Added competing HTTP document commits and missing exact-version restoration cases. Targeted
CI now starts the real API and MongoDB as well as the local storage/scanner containers.

Targeted execution 49126739278 passed all six external service cases and all four actual
HTTP vault cases, including competing commits and deleted-version restore refusal. The
workflow failed only the formatting check; corrected in the next revision. Full regression
and security gates must still pass on the corrected revision.

Full QA run 49126944653 passed 89 unit, 32 cross-browser, 6 external service, 4 vault HTTP,
11 API/database integration and 2 live browser executions, with zero blocking security findings.
The workflow failed formatting only. Targeted run 49126941070 also encountered a socket-close
race in the ClamAV readiness probe (unsettled top-level await). The next revision separates the
long assertion and settles the readiness promise on close, including fragmented PONG replies.
Corrective CI verification remains required.

Phase 2 resilience increment: authenticated Toxiproxy with run-specific storage
and scanner proxies, HTTP dependency disconnection and recovery, and a real
MongoDB late-write failure that verifies complete document commit rollback.
Candidate preflight and full QA evidence required; MongoDB network partition,
timeouts/latency toxic scenarios, browser upload and external image scans remain open.

Phase 2 next resilience increment: API-only MongoDB proxy, independent database
verification during network outages, login recovery and idempotent interrupted
dose acknowledgement, scanner latency and actual deadline tests. Full candidate
verification required. Broader API workflows, browser upload and external image
security scanning remain open.

Candidate full run 49131942189 passed MongoDB outage and retry cases (2/2),
scanner latency, storage/scanner disconnect recovery and all existing security
gates. The timeout toxic produced the required HTTP 503 but closed early (293 ms
test duration), so the assertion expecting 59 seconds failed. The corrected
candidate separates HTTP fail-closed recovery from deterministic protocol-level
60-second timeout testing. The real scanner implementation and deadline are
unchanged. Both cases remain mandatory in full QA; promotion requires green CI.

Phase 2 external image security candidate: add independent Trivy high/critical
gates for the exact pinned Moto, ClamAV and Toxiproxy images before starting
the external QA services. Preserve scan logs and fail closed on findings or
scanner errors. CI execution and any necessary remediation remain pending.
No production acceptance closure is claimed.

## Real infrastructure candidate evidence

Real-mode execution is not yet verified. Existing synthetic traceability remains unchanged;
cloud provider network interruption uses isolated TLS-transparent routing and is pending live
verification. Provider primary election is explicitly blocked until supported and authorized.
All performance profiles are deferred, including the bounded integration sample; correctness
concurrency remains in scope. No cloud acceptance is claimed until actual provider execution
and repeat-run evidence pass.

Persistent-slot candidate: existing manual indexes are verified read-only in Atlas diagnostics;
new QA databases are bounded by module, with scoped cleanup/reconciliation and retained history.
Provider index-creation error 8000 is not yet classified. Live repeat-run evidence remains required.
