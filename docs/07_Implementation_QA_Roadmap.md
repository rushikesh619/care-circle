# CareCircle implementation and QA roadmap

Last reconciled: 20 December 2026 (pilot phase tracker below). This is the operational progress tracker, not a replacement
for the six normative specifications, API contracts or the 78-finding acceptance matrix in
[document 06](06_QA_Traceability_Verification.md). Production release remains NO-GO.

For the living combined QA and application implementation coverage audit, see
[document 08](08_Implementation_Coverage_Audit.md). Update both audit sections with every
implementation increment and reconcile exact-SHA evidence after workflow completion.

## Status rules

- Pending: implementation or evidence not established.
- Partial: an existing staging capability covers some, not all, requirements.
- Implemented: candidate code exists; verification may still be pending.
- Verified (scope): exact commit and relevant CI evidence passed for the stated scope only.
- Blocked: an identified failure or dependency prevents acceptance.
- Production accepted: requires the applicable release evidence and approvals; no such acceptance
  is claimed here.

Feature status and QA status are independent. Never close an audit finding solely because a
workflow passes. Update this tracker, applicable specifications and evidence on each increment.

## Pilot development phase tracker (current)

**Read this section first for current development status. Update it in the same commit as every
pilot increment:** set the phase status, commit and evidence, and move finished work into the
completed table. Detailed increment notes stay in the dated sections at the end of this document.

Pilot decisions (owner, 16 December 2026, see the project's branch-consolidation note): synthetic
data only; free hosting (Render free web service, Atlas M0, about $1–2/month); no Redis, BullMQ
or Socket.IO (Mongo polling and the scheduled GitHub Actions reconcile job instead); email only,
no SMS or push. Development branch and deployment source: `production-foundation`; Render deploys
are manual. One phase at a time, each promoted only after its CI evidence passes and continued
only after owner confirmation.

Owner decisions, 19 December 2026: SMS, device push and Socket.IO real-time delivery are not
required for launch; Redis, BullMQ and Socket.IO are dropped from the v1 scope (Mongo polling
and the reconcile worker remain; documents 02–04 were amended for this on 20 December); hosting stays free
(Render free web service, Atlas M0, Mumbai); legal, privacy and government-policy review starts
in the final production phase; target for all functionality working, with notification syncing
and reminders, is 26 December 2026. Working rule: change, verify locally with targeted checks,
commit, push; full QA at promotion points only. Every increment is recorded in this tracker.

Phase status values: Not started · In progress · Verified (scope), promoted · Owner action
needed · Blocked. "Verified (scope)" means synthetic-staging CI evidence for the stated scope,
not production acceptance.

### Phase 0 — foundation hardening (agreed 19 December 2026)

Small, path-independent fixes that every later phase relies on. Baseline on 19 Dec: 177 unit
cases, coverage lines 53.7% / branches 88.9% / functions 60.1%, `npm run validate` green.

| Step | Work | Status | Commit / evidence | Next step |
| --- | --- | --- | --- | --- |
| 0.1 | Error boundary: unexpected failures logged with request id, error class, safe code and stack frames (never the message); unmatched `/api/v2` paths 404 `RESOURCE_NOT_FOUND` instead of 503; `/devices` 501 `NOT_IMPLEMENTED` | Verified (scope), 19 Dec | `130c282`; quality run 50466027528 and 50466022778 (184 unit cases, coverage 54.0/88.9/60.6, build, mocked browser) plus local server smoke on Atlas | Deploy with the next Render release |
| 0.2 | Key ring (`server/keys.mts`): one HKDF-derived key per purpose (token signing, MFA sealing, invite encryption, invite binding, cursors, attempts, challenges, Redis throttle), key ids on ciphertexts, bound invites and access tokens, `JWT_SECRET_PREVIOUS` rotation window, `npm run reseal` (with `--dry-run`) | Implemented, verified locally | 192 unit cases incl. `tests/keys.test.mjs` (6) and rotation cases in invite-crypto/identity/privacy; server typecheck and lint; dry-run reseal against the pilot database (1 legacy MFA secret would move); the pilot's real legacy ciphertext decrypts under the ring; local server accepts kid-tagged tokens and rejects raw-signed ones. `a569838`, quality run 50468214465 passed | Verified (scope), 19 Dec. After the Render deploy, run `npm run reseal` once from an operator machine (see app/README "Secret rotation") |
| 0.3 | QA-VIS-01 sign-in/registration screenshot baselines refreshed from the `carecircle-offline-qa` artifact of full regression 49878598997 (reviewed: copy changes only, layout intact; auth screens unchanged since that run) | Verified (scope), 19 Dec | Four PNGs in `app/tooling/live-e2e/qa-foundation.spec.mjs-snapshots/` (`32c9238`); full regression 50468866651 on `32c9238`: QA-VIS-01 passed on both viewports, live browser 7 of 7 per viewport, mocked browser 52, ZAP clean. That run's only failure was QA-AUTH-PENDING, which still asserted the pre-0.1 `503` for `/devices`; corrected to `501 NOT_IMPLEMENTED` with Phase 2 | — |
| 0.4 | `actions/checkout`, `actions/setup-node` and `actions/upload-artifact` moved from v4 (deprecated Node 20 annotation on every run) to v7 in all seven workflows | Verified (scope), 19 Dec | `7f6c9f0`; quality run 50466423650 passed with no annotations; other workflows exercised on their next trigger | — |
| 0.5 | Coverage gate ratcheted from lines 47 / branches 85 / functions 60 to 52 / 87 / 60 (measured 54.0 / 88.9 / 60.6 after 0.2); further steps toward 70% lines need route-level tests and follow the pilot phases | Implemented (first step) | `npm run test:coverage:gate` passes locally; quality workflow on push | Raise again after phases 2 and 3 add server tests |
| — | Reconcile and email digest end-to-end on the hosted pilot | Deferred by owner (19 Dec) | Manual run 50461480117 | Test later; see open items |

### Remaining roadmap (agreed 17 December 2026)

| Phase | Work | Roadmap ID | Status | Commit / evidence | Owner action / next step |
| --- | --- | --- | --- | --- | --- |
| 1 | Email reminders and alerts: opt-in digest emails for inbox notifications, sent by the scheduled reconcile job; Account security → Email notifications | A07 (email channel), A06 | Verified (scope), promoted 17 Dec 2026 · Scheduled job disabled until owner setup | `c2e986e` code, `439bbc6` evidence; full regression run 49878598997 (all MongoDB suites 0 failures incl. QA-EXIST-12, QA-NOTIFY-01) | Set the `pilot` environment secrets/variables (app/README "Email notifications and the scheduled reconcile job"), run **Pilot reconcile** once manually, deploy `439bbc6` or later on Render. The scheduled job has not run yet. |
| 2 | Privacy request fulfilment: operator CLI review (`npm run privacy-admin`), JSON data export download in the app for access/export requests (REST 2.12.0), soft-delete account closure for delete requests, name correction for rectify, circle consent withdrawal, SYSTEM-actor audit and outbox events | A08 | Verified (scope), 19 Dec | `9c4cff3` (QA-AUTH-PENDING 501), `6eb826c`; quality runs 50474044998 and 50474041297 passed (205 unit cases, coverage 57.6 / 89.5 / 62.5, build, mocked browser); local end-to-end on a disposable replica set, see "Phase 2 privacy request fulfilment — 19 December 2026" below | Deploy with the next Render release; QA suites (incl. the corrected QA-AUTH-PENDING) run on the next full regression. Owner decisions 19 Dec: soft delete only, operator CLI as the only reviewer, in-app JSON download |
| 3 | Account security: MFA recovery codes (sign-in, in-app confirmation and authenticator replacement), change password, change name, delete account through the privacy DELETE flow | A06 | Verified (scope), 19 Dec | `2c3890e`; quality runs 50477901221 and 50477897668 passed; follow-up (recovery code at the confirmation prompt) `4317624`, quality runs 50480739198 and 50480734915 passed (213 unit cases, full mocked browser suite, build); local end-to-end on a disposable replica set, see "Phase 3 account security — 19 December 2026" below | Deploy with the next Render release; QA identity suites run on the next full regression |
| 4 | Offline mode: read-only team roster with last-sync time, pending-sync dose overlay, conflict review (AC-05 to AC-07). Increments: 4a offline read-only view (AC-06); 4b durable dose queue with pending-sync overlay (AC-07); 4c reconnect replay, conflict review and revoked purge (AC-05) | A04 | Verified (scope), 19 Dec (4a, 4b, 4c) | 4c: `129ac27`, quality runs 50492013664 and 50492017191 passed; see "Phase 4c offline replay, revoked purge, account switch and tabs — 19 December 2026" below. 4b: `cb68fd8`, quality runs 50488110766 and 50488114438 passed (with `d6b27fb`). 4a: `7176936`, quality runs 50481538348 and 50481534996 passed | Deploy with the next Render release; live QA-OFFLINE-02 runs on the next full regression. Next: Phase 5 |
| 5 | Care recipient profile, SOS details with explicit unknowns, consent steps (APP-02, AC-09). Increments: 5a recipient profile and SOS card (date of birth, gender, insurance, doctor; every unrecorded field shown as Unknown); 5b consent steps at circle creation | — | In progress: 5a Verified (scope), 20 Dec; 5b Verified (scope), 20 Dec | 5a: `805b7fe`, targeted QA run 50600575294 passed (preflight and the mocked browser suite on four browsers); see "Phase 5a recipient profile and SOS card — 20 December 2026" below ; 5b: `7e17ec3`, targeted QA run 50611830524 passed (preflight and the mocked browser suite on four browsers); see "Phase 5b consent steps at circle creation — 20 December 2026" below | Deploy with the next Render release |
| R | Real-flow switch (owner request 20 Dec): one variable, `APP_ENV`, selects the synthetic flow (`dev`) or the real flow (`stage`, `production`). Increments: R1 server rules; R2 client wording, forms and consent notice; R3 deployment switch-over and regression | — | In progress: R1 Verified (scope), 20 Dec; R2 Verified (scope), 20 Dec; R3 not started | R1: `cfa63c7`, targeted QA run 50617115821 passed (preflight and the mocked browser suite on four browsers); see "Real-flow switch R1 (server) — 20 December 2026" below ; R2: `ff4db43`, targeted QA run 50618987394 passed (preflight and the mocked browser suite on four browsers); see "Real-flow switch R2 (client) — 20 December 2026" below | Owner decides when a deployment moves to `APP_ENV=stage`; set the same value on the Render service and the `pilot` environment variable (R3) |
| B1 | Branding: rename the product to **Ovi** with the Care ring mark (provisional, trademark check pending), favicon and icons, user-facing text in the app, emails, API docs and new authenticator enrolments; rotating Care ring loading screen. Infrastructure names unchanged | — | Merged 19 Dec (pull request #2) | `f8c1910`, merge `847c7c8`; see "Branding: Ovi and the loading screen — 19 December 2026" below | Refresh QA-VIS-01 baselines from the next full regression after review; set the `EMAIL_FROM_NAME` variable to Ovi where it is set to CareCircle |
| U1 | UI/UX step 1 (owner request 25 Dec): notifications that work like an issue tracker's. Nobody is notified of their own action; recipients follow the role hierarchy; inbox entries say who did what and open the handover; unread count in the sidebar; mark all as read; care-recipient default and switch (REST 2.20.0). Later steps (header and settings, emergency view, offline emergency card, handovers, medications, vault, session error code, logging) are listed in the project's UI/UX roadmap note | — | Merged into `production-foundation` on 25 Dec 2026 (PR #4, merge `b66d3a5`); not deployed. Before the merge: candidate on `qa/preflight-notifications`, code at `41a3968`. Evidence 25 Dec 2026: Candidate preflight 51677231639 passed (335 unit tests); quality 51677237285 passed (mocked browser, desktop and mobile); offline full regression 51677310488: integration 13 of 13 (QA-EXIST-12, new QA-NOTIFY-02), business journeys 44 of 44, mocked browser 144 passed. That run still ends FAIL on six cases that fail the same way without this change (baseline run 51677307670: `1d0b805` plus the two stale count corrections): QA-AUTH-WRITE for `post_auth_mfa_recovery_codes_email`, `post_auth_password` and `patch_account_profile` (no request fixtures), QA-DB-01 (index test does not expect `isDeleted`), QA-VIS-01 (signed-out screenshots differ from the stored baselines), QA-ORDER-01 (expects the workspace to be cleared offline; the app now keeps a read-only copy). QA-BIZ-04 failed once on `ce2c1fa` (run 51673724851: one of two simultaneous invitation accepts returned 503) and passed on the rerun and on the baseline; that path is not touched by this change | — | Owner review of PR #4, then promote and deploy; repair the six stale QA cases separately |
| U2 | UI/UX step 2 (owner go-ahead 25 Dec): workspace header and Settings. Sticky header with the care circle switcher (create and join inside it), SOS button, notification bell with a recent-updates drawer, and account menu; Settings page in four sections; design tokens, 16px base text and button states; shared `Menu`, `Dialog`, `useConfirm` and `Icon` components; three browser prompts replaced; the sidebar's Notifications item removed in favour of the bell (owner request, 25 Dec). No API, contract or server change | — | Merged into `production-foundation` on 25 Dec 2026 (PR #6, merge `8718cdc`; PR #5 had put it on the U1 branch only); not deployed. Before the merge: candidate on `qa/preflight-header-settings`, code at `9b8ff05`. Evidence 25 Dec 2026: Candidate preflight 51738632112 passed (345 unit tests); quality 51738638321 passed (86 mocked-browser tests on desktop and mobile, 14 of them in the new `tooling/e2e/shell.spec.mjs`); offline full regression 51738629364: integration 13 of 13, business journeys 44 of 44, mocked browser 172 of 172 in four engines (5.4 minutes), and the live browser journeys QA-UI-02 (now also checking the notification panel and page, the open menus and each Settings section for accessibility and overflow) and QA-UI-04 pass on desktop and mobile. That run ends FAIL only on the six stale cases listed under U1 (QA-AUTH-WRITE ×3, QA-DB-01, QA-VIS-01, QA-ORDER-01). Earlier runs of this step and what they showed: 51718654729 failed QA-UI-02 because the accessibility check measured a menu while it was still fading in (the check now waits for opening animations); 51724153872 lost the mocked-browser stage to the runner's 5-minute stage limit with 150 of 172 tests done and passing (that stage now has 10 minutes in `qa/run.mjs`); 51727090946 stopped while the runner downloaded browsers, before any browser test; 51730173519 failed QA-BIZ-04 the same way as once under U1 (one of two simultaneous accepts of a single-use invitation returned 503; this step changes no server file and the case passed in every other complete run of the branch, so it is intermittent and needs its own fix); 51734590654 failed QA-UI-02 on mobile because opening Settings left the page part-scrolled with two sidebar items half under the sticky header (Settings now opens at the top of the page). Not checked on a real phone or with a screen reader; QA-VIS-01 baselines will need a refresh for the 16px text | — | Owner review after U1 is merged; fix QA-BIZ-04 and refresh the QA-VIS-01 baselines when the stale cases are repaired |
| U3 | UI/UX step 3 (owner go-ahead 25 Dec): Emergency view. Full-screen view from the SOS button with call buttons (real flow only), critical health details, current medicines, hospital directions through the device's maps app, insurance, sharing and a missing-details prompt; works offline. Pure rules in `src/emergency-rules.mts` and `src/map-links.mts`. No API, contract or server change | — | Merged into `production-foundation` on 25 Dec 2026 (PR #7, merge `7515357`); not deployed. Before the merge: candidate on `qa/preflight-emergency-view`, code at `a602076`. Evidence 25 Dec 2026: Candidate preflight 51747858718 passed (359 unit tests); quality 51747863492 passed (100 mocked-browser tests on desktop and mobile, 16 of them in the new `tooling/e2e/emergency.spec.mjs`); offline full regression 51747861022: integration 13 of 13, business journeys 44 of 44, mocked browser 200 of 200 in four engines (7.0 minutes of the stage's 10), and the live browser journeys pass on desktop and mobile, QA-UI-02 now including an accessibility and overflow check of the Emergency view. The run ends FAIL only on the six stale cases listed under U1 (QA-AUTH-WRITE ×3, QA-DB-01, QA-VIS-01, QA-ORDER-01). Not checked: a real phone's dialler, maps app or share sheet (the tests check the links and stub the share and clipboard calls), a screen reader, and the hosted site | — | Deploy with the next release; check the dialler, maps app and share sheet on a real phone |
| U4 | UI/UX step 4 (owner go-ahead 25 Dec): offline emergency card, device part. Each care circle's emergency details are kept on the device, encrypted (`src/emergency-card-rules.mts`, `src/emergency-card.mts`, `src/use-emergency-cards.ts`); an offline app shell (`public/sw.js`, built apps only) opens the app with no connection; the sign-in screen offers the saved details when the session cannot be checked; SOS falls back to the saved copy when the workspace has no usable records (offline past 24 hours); "Keep emergency details on this device" switch in Settings; erased on sign-out, any session refusal, another account, leaving the circle, or switch-off; a session renewal with no answer keeps the records instead of blanking the workspace. No API, contract or server change | — | Merged into `production-foundation` on 25 Dec 2026 (PR #8, merge `c460853`); not deployed. Before the merge: candidate on `qa/preflight-offline-emergency-card`, code at `56af0c1`. Evidence 25 Dec 2026: Candidate preflight 51768494668 passed (383 unit tests, coverage 77.87 / 93.75 / 84.52); quality 51768500330 passed (120 mocked-browser tests on desktop and mobile, 20 of them in the new `tooling/e2e/emergency-card.spec.mjs`); offline full regression 51774334201: integration 13 passed and 1 skipped, business journeys 44 of 44, mocked browser 240 of 240 in four engines (8.6 minutes; the stage limit in `qa/run.mjs` is now 15), and the live browser journeys pass on desktop and mobile, including the new QA-UI-05 (`tooling/live-e2e/offline-shell.spec.mjs`: the one journey that lets the service worker run; it reloads with no connection, opens the saved details from the sign-in screen with accessibility and overflow checks, restores the session on reconnect and checks that sign-out erases the copy). The run ends FAIL only on the six stale cases listed under U1 (QA-AUTH-WRITE ×3, QA-DB-01, QA-VIS-01, QA-ORDER-01). Earlier runs of this step and what they showed: 51763605193 and 51767730478 failed QA-UI-05 because the offline shell never finished installing against the real server (every response is `no-store`, and the install held several unread responses, which used up the browser's connections; each file is now stored as it arrives, reproduced locally with the server's headers and covered by a unit test); 51768493462 passed QA-UI-05 but failed the live journey "real login, handover mutation, persisted state, reload and logout" once on mobile (the "No confirmation received" message did not appear within 5 seconds; it passed on desktop in that run and on both sizes in the three other runs of this branch, with no change to the code in between, so it is intermittent). `qa/run.mjs` now prints failed Playwright cases before the output tail (`qa/failure-blocks.mjs`), which is how the first failure became readable. Not checked: a real phone (installing the shell, airplane mode, the dialler from a saved copy), Safari and Firefox service workers (the live journey runs in Chromium only; the mocked tests of the saved copy run in four engines with service workers off), a screen reader, and the hosted site | — | Step 8 (session error code) so that an expired session no longer erases the copy; owner and legal decision on mentioning the device copy in the consent notice; check on a real phone |
| U5 | UI/UX step 5 (owner go-ahead 25 Dec): Handovers redesign. Compact cards with one main action and a menu; details panel; create and edit panel; dialogs for assign, decline, cancel, note, complete and correct; errors shown inside the open dialog; discard question; typed input survives a list refresh; maps links on places (pasted link as pasted, otherwise directions); skeleton, kept-while-filtering and empty states; filters behind a button on phones. Handover code split out of `CareModules.tsx` (`Handovers.tsx`, `HandoverCard.tsx`, `HandoverDetails.tsx`, `HandoverForm.tsx`, `HandoverDialogs.tsx`, `LinkedDocuments.tsx`, `care-common.tsx`, `handover-card-rules.mts`). No API, contract or server change | — | Merged into `production-foundation` on 25 Dec 2026 (PR #9, merge `9348bc6`, code at `a914d4d`); not deployed. The merge came before the last test fix, so one follow-up pull request carries it: three menu assertions in `tooling/e2e/handovers.spec.mjs` compared raw text, to which WebKit adds a line break; they now compare with `toHaveText` (`d6ac7b0`, tests only). Evidence 25 Dec 2026: Candidate preflight 51793844801 passed (401 unit tests, coverage 78.37 / 93.91 / 84.81); quality 51789253190 passed (148 mocked-browser tests on desktop and mobile, 28 of them in the new `tooling/e2e/handovers.spec.mjs`); offline full regression 51793843271 on `d6ac7b0`: integration 13 passed and 1 skipped, business journeys 44 of 44, mocked browser 296 of 296 in four engines (8.7 minutes of the stage's 15), and the live browser journeys pass on desktop and mobile, QA-UI-02 now also opening the handover menu, the details panel and the completion dialog with accessibility and overflow checks. The run ends FAIL only on the six stale cases listed under U1 (QA-AUTH-WRITE ×3, QA-DB-01, QA-VIS-01, QA-ORDER-01). Earlier runs of this step and what they showed: 51788554416 stopped at the format check (two files formatted by a newer Prettier than the pinned 3.6.2); 51789247117 on `a914d4d`, the merged code, failed the three WebKit menu assertions described above (293 of 296) and, on desktop, the live journey "real login, handover mutation, persisted state, reload and logout" at the same step as once under U4 (the "No confirmation received" message did not appear within 5 seconds). That journey has now failed in 2 of the 7 full runs since U4 began, once per screen size, and passed in the rest with no code change in between; before U4 it had not failed. The cause was found afterwards and is in the test itself, not the app: see "Intermittent live journey repaired (tests only)" below (pull requests #10 and #11, merged 25 Dec 2026). Not checked: a real phone, a screen reader, the hosted site, and the evidence upload inside the completion dialog against real storage (the mocked tests complete without a document) | — | Done: follow-up merged (PR #10) and the intermittent journey repaired |
| U6 | UI/UX step 6 (owner go-ahead 25 Dec): Medications redesign. Two views, Doses and Medicines. The day is listed by part of the day in time order on the circle's clock, with a progress line, the next dose marked and every status as its own word and colour; Missed keeps "not proof that the dose was not given" in words. Taken and Skipped open one dialog with the "Record only an action that already happened" reminder in place of the chain of browser pop-ups, online and offline; a reason is asked only for a skip or a late entry, and a tick only when another member said they would give the dose. "I'll give this" and "I can't after all" replace Claim and Release. Corrections, stopping a medicine and recording an as-needed dose are dialogs. Adding and editing a medicine is a side panel with times chosen as chips (Morning, Afternoon, Night presets and any other time) and problems named at their fields. Placeholder, dimmed-while-loading, empty and failed states. "Medicine" replaces "regimen" and "As needed" replaces "PRN". Medication code split out of `CareModules.tsx` (`Medications.tsx`, `DoseCard.tsx`, `DoseDialogs.tsx`, `MedicineCard.tsx`, `MedicineForm.tsx`, `MedicineDialogs.tsx`, `medication-rules.mts`); shared `ui/FormDialog.tsx` and `useSettling`. No API, contract or server change | — | Merged into `production-foundation` on 26 Dec 2026 (PR #12, merge `400a59c`); not deployed. Evidence 26 Dec 2026 on `4d2a086`: Candidate preflight 51834554767 passed (425 unit tests, 24 of them new in `tests/medication-rules.test.mjs`; coverage 79.10 / 94.09 / 85.35); quality 51834560134 passed (192 mocked-browser tests on desktop and mobile, 36 of them in the new `tooling/e2e/medications.spec.mjs`); offline full regression 51834552566: integration 13 passed and 1 skipped, business journeys 44 of 44, mocked browser 384 of 384 in four engines (13.2 minutes), live journeys pass on both screen sizes, including QA-UI-03 with the recording dialog and accessibility checks of the dialog and the Medicines view. It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). The first full run (51830625820, `be2d2cb`) stopped the four-engine browser stage at its 15-minute limit with 321 of 384 tests done and all passing; the limit is now 25 minutes (`app/qa/run.mjs`). Not checked: a real phone, a screen reader, the hosted site, a linked prescription against real storage | — | Done. Decided by the owner on 26 Dec 2026: the reminder is shown inside the recording dialog, with nothing recorded until its Confirm button is pressed, instead of as a separate pop-up before it |
| U7 | UI/UX step 7 (owner go-ahead 26 Dec): Vault redesign. Documents listed under the month they were added, each card with a file-type icon, category, document date, type, size and who can open it; one main action (Preview image, Download or Restore) and a menu for the rest; category chips and search as you type. The preview opens in a dialog and stays only while a refresh still lists the document. Downloads are saved under the document's title. Sharing, stopping sharing and archiving ask first; sharing names the caregivers who gain access. Upload moved into a side panel: drop zone, the file checked the moment it is chosen, title suggested from the file name, category chips, four upload steps shown, retry of the same upload. Plain messages where uploads are unavailable; the receipt that pointed to a field that does not exist is gone. Placeholder, dimmed-while-loading, empty and failed states. Code: `Vault.tsx`, `DocumentCard.tsx`, `VaultUpload.tsx`, `DocumentPreview.tsx`, `document-download.ts`, `document-rules.mts`. PDF and WebP stay download-only. No API, contract or server change | — | Built on branch `qa/preflight-vault`; pull request open against `production-foundation`; not merged, not deployed. Evidence 26 Dec 2026 on `e868c7b`: Candidate preflight 51845755338 passed (441 unit tests, 16 of them new in `tests/document-rules.test.mjs`; coverage 79.53 / 94.22 / 85.65); quality 51846309557 passed (226 mocked-browser tests on desktop and mobile, 34 of them in the new `tooling/e2e/vault.spec.mjs`, which is also the first browser test of the upload flow); offline full regression 51846307089: integration 13 passed and 1 skipped, business journeys 44 of 44, mocked browser 452 of 452 in four engines (21.6 minutes; the stage limit is raised from 25 to 40 minutes), live journeys pass on both screen sizes. It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). Not checked: an upload against real storage from the new panel (the live suite does not upload through the screen), the camera option and drag and drop on a real phone, a screen reader, the hosted site | — | Merged into `production-foundation` on 26 Dec 2026 (pull request #13); not deployed. The owner accepted (1) the preview staying open across a refresh while the document is still listed and (2) downloads named after the document title, and decided (3) that a PDF must be viewable before download: row U7a |
| U7a | Vault, PDF preview (owner decision 26 Dec, no API change): "Preview PDF" on a PDF's card and in a handover's linked documents shows the file as pictures of its pages, one at a time, drawn to a canvas by a bundled pdf.js (`pdfjs-dist` 6.5.438, loaded on demand, served from the app's origin). One audited read per preview; no object URL, iframe or cache; no link, form or script in the file runs; XFA and WebAssembly off; content security policy unchanged; locked and unreadable files say so. `docs/04` "PDF preview" replaces the download-only rule. Evidence 26 Dec 2026 on `1eb7ec6`: Candidate preflight 51858781363 passed (454 unit tests, 13 of them new in `tests/pdf-rules.test.mjs`; the build ships the viewer's files under `dist/assets/pdfjs-6.5.438/`); quality 51858785482 passed (234 mocked-browser tests on desktop and mobile, 8 of them new, drawn by the real viewer: two pages checked by colour, one content read however many pages are turned, a one-page file, a locked file, a file that is not a PDF, a damaged file, a size mismatch, WebP); offline full regression 51858779719: mocked browser 468 of 468 in four engines (Chromium, Firefox, WebKit; 16.9 minutes), integration 13 passed and 1 skipped, business journeys 44 of 44, live journeys pass on both screen sizes including the new QA-UI-05 (`tooling/live-e2e/pdf-preview.spec.mjs`: the preview against the built app and the real server, with its worker started from `/assets/`, no refusal under the content security policy and the accessibility check on the dialog). It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). Not checked: a PDF read from real storage, real-world files (scans, forms, large reports), a real phone, a screen reader, the hosted site | — | Merged into `production-foundation` on 26 Dec 2026 (pull request #14); not deployed. Keep `pdfjs-dist` current (it reads untrusted files). Not built: zoom, text selection, thumbnails |
| U8 | UI/UX step 8 (owner go-ahead 26 Dec; backend change, REST 2.21.0): the server tells a session that ran out from one that was withdrawn, and the saved emergency details follow option B. A session past its 30 days that nobody withdrew answers 401 `SESSION_EXPIRED` (renewal and every authenticated request); withdrawn, unknown and closed-account sessions keep `SESSION_REVOKED`. To make that answer possible, the refresh cookie and the hash of the session's newest renewal token are kept 365 days past the session's end (`app/server/session-state.mts`); withdrawal wins over expiry, so a later "Sign out of all devices", password change or account closure still erases the copy on a device whose session had already run out. On the device, `SESSION_EXPIRED` signs the person out and keeps the saved details on the sign-in screen; every other refusal, sign-out (also after expiry) and another account signing in still erase them. Rules and limits in `docs/04` ("When it is erased, and when it is kept"). Evidence 26 Dec 2026 on `54b4300`: Candidate preflight 51882298818 passed (466 unit tests, 12 of them new: `tests/session-state.test.mjs` and additions to `session-rules` and `emergency-card-rules`; coverage 79.84 / 94.34 / 85.97); quality 51882302015 passed (244 mocked-browser tests on desktop and mobile, 10 of them new in `tooling/e2e/emergency-card.spec.mjs`: details kept at the next start and while the app is open, erased once the server says withdrawn, erased by signing out after expiry, erased by another account signing in); offline full regression 51882299710: integration 13 passed and 1 skipped, business journeys 44 of 44, identity lifecycle 5 of 5 including the new QA-ID-05 against a real database (cookie and token lifetimes, both codes, cookie kept on expiry and cleared on withdrawal, "sign out of all devices" reaching a session that had already run out), mocked browser 488 of 488 in four engines (27.7 minutes of the 40-minute limit), live journeys pass on both screen sizes. It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). Not checked: a real 30-day expiry (the tests move the session's end time in the database), how real browsers keep a 395-day cookie, a real phone, the hosted site | — | Merged into `production-foundation` on 26 Dec 2026 (pull request #15); not deployed. Still for the owner to confirm: the 365-day period, and that after it an unrecognised device is treated as withdrawn |
| U8a | Fixes reported by the owner from a phone on the hosted site (26 Dec, no API change). (1) The "Share emergency details?" question inside the Emergency view had no side padding, a red capital heading and a button cut off at the edge: every question dialog is now drawn at the end of the page instead of inside the drawer or full-screen view that asks it, so it cannot pick up that view's layout. (2) The upload panel (Vault and handover evidence) showed the browser's stock "Choose file" control twice, also under "Take a photo": two named buttons, "Choose a file" and "Take a photo" (camera, phones only), now open the controls, which are kept off screen. (3) Found while testing: Escape pressed straight after typing in the upload panel could close it without the "Discard changes?" question, because the panel learned about the typed input one step late; it is now told before the next key is handled (30 of 30 local runs, was failing about one in four). Evidence 26 Dec 2026 on `1f50026` (stacked on the logging step): Candidate preflight 51900114070 passed (505 unit tests); quality 51900118371 passed (256 mocked-browser tests on desktop and mobile; one new test for the file and camera buttons, and new layout checks on the share question); offline full regression 51900116251: mocked browser 512 of 512 in four engines (30.2 minutes of the 40-minute limit), integration 13 passed and 1 skipped, business journeys 44 of 44, live journeys pass on both screen sizes, server log check ok. It ends FAIL only on the six stale cases. Not checked: the camera opening on a real phone (the test checks that the control asks for it), the hosted site after redeploy | — | Owner: review, merge and redeploy |
| U8b | Date fields (reported by the owner from the hosted site, 26 Dec, no API change). (1) In the date and time picker the date had one column of four, so in a side panel the year was cut off ("dd-mm-yyy"): the date now has a row of its own with the hour, minutes and AM/PM under it, on every screen size, and a date field is never narrower than 10.5rem. (2) Each date field accepts only the days that make sense for it (`app/src/date-limits.mts`; table in docs/05): a handover's scheduled time is today or later; a corrected dose time and a document date are today or earlier; a medicine's start is any day and its end is today or later; the Timeline and audit trail filters stop at today and keep From on or before To; the Medications day is any day; the year stays between 1900 and ten years ahead. The calendar offers only those days and the form refuses a typed value that breaks the rule; a value that was not changed on Edit is left alone, so a handover or medicine whose date has passed can still be corrected. (3) Two handover tests typed the fixed date 2026-12-30 and would have failed from 31 December; they now plan three days ahead of the day they run. Evidence 26 Dec 2026 on `b1b677d`: Candidate preflight 51909414751 passed (517 unit tests, 12 new); quality 51909436942 passed (260 mocked-browser tests on desktop and mobile, 4 new); offline full regression 51909432017: mocked browser 520 of 520 in four engines (24.4 minutes of the 40-minute limit), integration 13 passed, business journeys 44 of 44, identity lifecycle 5 of 5, live journeys pass on both screen sizes, server log check ok (1,226 lines). It ends FAIL only on the six stale cases. Not checked: a real phone, the hosted site after redeploy | — | Owner: review, merge and redeploy |
| U9 | UI/UX step 9, the last (owner go-ahead 26 Dec; backend change, REST 2.22.0): logging on the server and the screen. Server: one JSON line per request (`requestId`, user and circle ids, method, masked route, status, duration; refusals as warnings with the code, failures as errors with class, code and stack locations; slow and aborted requests marked), `startup`, `job` and `email` event lines, `LOG_LEVEL`; a field allowlist in `app/server/log.mts` keeps anything a person typed, any secret and any error message out of every line. Screen: `logger.ts` (lint rule against `console` elsewhere), reports of uncaught errors, unhandled promises and failed renders to the new `POST /client-logs` (no message, rate limited on both sides, nothing stored), a crash screen with Reload, and a "Reference" code on error messages after a server failure. No dependency added: the logger is about 150 lines of the app's own code in place of the `pino` package the plan named. Rules in `docs/04` ("Logging"); operator notes in `app/README.md` ("Logs"). Evidence 26 Dec 2026 on `9f2f554`: Candidate preflight 51892312875 passed (505 unit tests, 39 of them new: `tests/log.test.mjs`, `request-log.test.mjs`, `request-log-http.test.mjs` and `client-log-rules.test.mjs`); quality 51892317149 passed (254 mocked-browser tests on desktop and mobile, 10 of them new in `tooling/e2e/logging.spec.mjs`: the reference on a failure, reports without messages, no report for lost connections and refusals, the crash screen and Reload); offline full regression 51892311303: integration 13 passed and 1 skipped, business journeys 44 of 44, identity lifecycle 5 of 5, mocked browser 508 of 508 in four engines (23.1 minutes), live journeys pass on both screen sizes, and the new `server-log` stage read all 1,225 lines the real server wrote during the run (596 request information lines, 584 warnings, 38 errors from the fault-injection tests, 7 start-up lines): every line well formed, every request with its id, no test account's e-mail address or other typed text anywhere. It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). The first run on `71fa1cd` stopped at the traceability stage, which counts the contract's operations (90, now 91); fixed in `9f2f554`. Not checked: the lines as they appear in Render's log view, a report sent from a real phone, the hosted site | — | Owner: review and merge; deploy when ready. Log retention is the host's setting (7 days on Render's Hobby workspace) |
| U10 | UI/UX second round, step 10 (owner go-ahead 26 Dec; no API change): wording and small fixes. The second round covers the first-run journey, Team, Sync and Timeline (steps 10 to 18; build order in the project's UI/UX roadmap note, section 13). This step: (1) test-only wording no longer reaches the real flow: "ask the local development operator" after registering and after a reset request, "Verify your test account", and "verified test email" / "Intended test email" on the invitation form now have a text per flow in `app/src/app-mode.mts`, and the recovery-code help ends "Contact the team for help." in place of "contact the pilot team for help" (owner's wording, 26 Dec); (2) the password rule "12 characters or more" is shown under the field on Register and on the new password after a reset, with the limits in one place (`app/src/account-rules.mts`) and held against the server's check by a unit test; (3) authenticator setup gets "Copy setup key" on every device and, on a phone or tablet, "Open in authenticator app" made from the enrollment's `otpauth` address (`app/src/authenticator-setup-rules.mts`: which devices, and which addresses may become a link). Tests: `tests/authenticator-setup-rules.test.mjs` (new), additions to `tests/app-mode.test.mjs` and `tests/account-security.test.mjs`; browser tests added to `tooling/e2e/real-flow.spec.mjs`, `recovery-codes.spec.mjs` and `auth.spec.mjs` | — | Merged into `production-foundation` on 26 Dec 2026 (PR #19, merge `83349f1`, code at `d37dcd0`); not deployed. Evidence 26 Dec 2026: on `d37dcd0` Candidate preflight 51941901348 passed (527 unit tests, 8 of them new) and quality 51941904969 passed (266 mocked-browser tests on desktop and mobile, 6 of them new). On `20003bc`, the commit before the recovery-help wording: Candidate preflight 51940346499 (526 unit tests, coverage 81.33 / 94.72 / 87.08), quality 51940425615 (266) and offline full regression 51941304590: integration 13 passed, business journeys 44 of 44, identity lifecycle 5 of 5, mocked browser 532 of 532 in four engines (19.9 minutes), live journeys 7 of 9 on each screen size, server log check ok (1,225 lines). It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). Decided by the owner on 26 Dec 2026: "Open in authenticator app" stays on phones and tablets only. Not checked: the link opening an authenticator app on a real phone; a screen reader; the hosted site | — | Done |
| U11 | UI/UX second round, step 11 (owner go-ahead 26 Dec; no API change): account entry. The signed-out screens get a two-panel layout (owner's choice, option A): from 900px a brand panel with the Care ring, "Care, coordinated." and three benefits sits beside the form; on a phone it is the logo and tagline above the form (`app/src/AuthLayout.tsx`). The Sign in / Register / Verify toggle is gone: each screen is reached by a link and shows only its own fields (`app/src/identity-view-rules.mts`). Verifying straight after registering asks for the code alone, with the address shown and "Change email"; after a reload, or from "Enter a verification code", it asks for the address and password too. The authenticator or recovery code is a screen of its own ("Two-step sign-in") with "Use a different account". Codes are typed into one input drawn as six boxes (`ui/CodeField.tsx`). A refusal the person can act on is shown on the card, at the code field or above the form (`ui/Field.tsx`, `identityProblem`); anything else is still reported as a message with its reference. "Display name" on Register is "Your name". Registering no longer shows a second message beside the notice. The synthetic flow keeps its warning banner above the form; the real flow says what Ovi is not in a line under it. Tests: `tests/identity-view-rules.test.mjs` (new); `tooling/e2e/auth.spec.mjs`, `real-flow.spec.mjs` and `tooling/live-e2e/qa-foundation.spec.mjs` follow the renamed controls | — | Merged into `production-foundation` on 26 Dec 2026 (PR #20, merge `f35cfbf`, code at `e4c711d`); not deployed. Evidence 26 Dec 2026 on `e4c711d`: Candidate preflight 51947151917 passed (539 unit tests, 12 of them new in `tests/identity-view-rules.test.mjs`; coverage 81.64 / 94.80 / 87.21); quality 51947156300 passed (266 mocked-browser tests on desktop and mobile); offline full regression 51948060405: integration 13 passed, business journeys 44 of 44, identity lifecycle 5 of 5, mocked browser 532 of 532 in four engines (25.2 minutes of the 40-minute limit), live journeys 7 of 9 on each screen size, including QA-UI-01 (keyboard order and accessibility of the new sign-in and registration screens), server log check ok (1,225 lines). It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). The first push (`8d7ea66`) stopped at the format check: two type lists written by a newer Prettier than the pinned 3.6.2. Differences from the plan: `Stepper` and `OptionCard` are built in the steps that first use them (12 and 14); the screens stay in `Identity.tsx` with their rules in `identity-view-rules.mts`, not in a file each. Not checked: a real phone, a screen reader, the hosted site; QA-VIS-01 baselines (already stale) now differ further | — | Done; step 12 follows |
| U12 | UI/UX second round, step 12 (owner go-ahead 26 Dec; no API change): get started. The screen before a first care circle asks "How would you like to get started?" and offers two option cards (`ui/OptionCard.tsx`): "I have an invitation" and "Start a new care circle". The invitation is typed into a plain text field "Invitation code" (was a hidden field "Invitation token") that removes white space, counts the characters, explains a code that is too long or has a wrong character before it is sent, and has "Paste code" (`RedeemInvite` in `Groups.tsx`, rules in `join-rules.mts`). A request that needs approval opens a waiting screen (`GetStarted.tsx`) that keeps checking, opens the circle by itself and comes back after a reload in the same tab (session storage holds the account's id only). "Back to options" is the shared back link. Tests: `tests/join-rules.test.mjs` and `tooling/e2e/get-started.spec.mjs` (new); `circle-creation.spec.mjs` and `real-flow.spec.mjs` follow the renamed button | — | Merged into `production-foundation` on 26 Dec 2026 (PR #21, merge `89c9592`, code at `0549f41`); not deployed. Evidence 26 Dec 2026 on `0549f41`: Candidate preflight 51966461301 passed (546 unit tests, 7 of them new in `tests/join-rules.test.mjs`; coverage 81.77 / 94.84 / 87.28); CareCircle quality 51966484847 passed (278 mocked-browser tests on desktop and mobile, 12 new in `get-started.spec.mjs`); offline full regression 51966532081 completed: integration 13 passed, business journeys 44 of 44, identity lifecycle 5 of 5, mocked browser 556 of 556 in four engines (19.0 minutes), live journeys 7 of 9 on each screen size, server log check ok (1,225 lines). It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). Differences from the plan: the second card reads "Start a new care circle", not "Start a circle for someone I care for", because the person starting a circle may be the care receiver. Limits: the server has no way for a person to list their own waiting requests, so the waiting screen is remembered per tab; signing in on another device shows the two options again until the request is approved (a server answer for this belongs with step 16). Not checked: a real phone, a screen reader, the hosted site | — | Done; step 13 follows |
| U13 | UI/UX second round, step 13 (owner go-ahead 26 Dec; no API change): authenticator guided setup. Setting up two-step sign-in opens with "Add a second step to your sign-in" and two paths (`AuthenticatorSetup.tsx`, moved out of `Identity.tsx`): one screen for people who already use an authenticator app, and four guided steps with a stepper (`ui/Stepper.tsx`) for people who do not: get an app (store links for the device in hand), add the account, type the code, save recovery codes. The setup key is requested only when a screen shows it; a recent key is kept when going back and forth; a timed-out setup offers a new key (`authenticator-setup-rules.mts`). The code is typed into six boxes and a refused code is explained under them. "MFA" is no longer shown. Recovery codes: reason first, Download as the main button, copy confirmed, "I have saved them" set apart (`RecoveryCodeList.tsx`). Tests: `tooling/e2e/authenticator-setup.spec.mjs` (new), additions to `tests/authenticator-setup-rules.test.mjs`; `recovery-codes.spec.mjs` follows the new first screen | — | Merged into `production-foundation` on 26 Dec 2026 (PR #22, merge `928b3df`, code at `cba6c70`); not deployed. Evidence 26 Dec 2026 on `cba6c70`: Candidate preflight 51972330199 passed (554 unit tests, 8 of them new; coverage 81.96 / 94.90 / 87.40); CareCircle quality 51972391929 passed (286 mocked-browser tests on desktop and mobile, 8 new in `authenticator-setup.spec.mjs`); offline full regression 51972388754 completed: integration and business journeys passed, identity lifecycle passed, mocked browser 572 of 572 in four engines (28.8 minutes), live journeys 7 of 9 on each screen size, server log check ok (1,226 lines). It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). Store addresses opened and confirmed on 26 Dec 2026 (Google Authenticator and Microsoft Authenticator on Google Play and the App Store). Differences from the plan: the by-hand steps on a phone are numbered text, not pictures (no screenshots of other companies' apps); `Stepper` is built here, its first use, not in step 14; the QR code on a phone sits behind "Authenticator on another device?". Not checked: a real phone (the link opening an authenticator app, the store links), a real authenticator code, a screen reader, the hosted site | — | Done; step 14 follows |
| U14 | UI/UX second round, step 14 (owner go-ahead 26 Dec; no API change): create a care circle. The three-step form (`CreateCircle.tsx`, moved out of `Identity.tsx`) gets the stepper (Circle · Health · Consent), a title per step that takes focus, and its refusals on the form above the buttons. Allergies and conditions are answered with three choices side by side, "Not sure" · "None known" · "List them", with a line saying what the answer will mean (`HealthList` in `Groups.tsx`, also used by the profile editor; rules `listModes`, `listModeHint`). The consent notice is shown in a panel, one sentence a line with no word changed (`noticeSentences`), with its version on a small line under it; "Who is giving consent?" is two full-width choices. The request sent is unchanged. Tests: additions to `tests/onboarding-rules.test.mjs`, `tests/app-mode.test.mjs`, `tooling/e2e/circle-creation.spec.mjs`, `real-flow.spec.mjs`, `recipient-profile.spec.mjs` | — | Merged into `production-foundation` on 26 Dec 2026 (PR #23, merge `1e5c3dd`, code at `2a63ab3`); not deployed. Evidence 26 Dec 2026 on `2a63ab3`: Candidate preflight 51975698707 passed (560 unit tests, 6 of them new; coverage 82.06 / 94.92 / 87.47); CareCircle quality 51975703238 passed (286 mocked-browser tests on desktop and mobile); offline full regression 51975700327 completed: integration 13 passed, business journeys 44 of 44, identity lifecycle 5 of 5, mocked browser 572 of 572 in four engines (37.4 minutes of the stage's 40), live journeys 7 of 9 on each screen size, server log check ok (1,226 lines). It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). Differences from the plan: the notice keeps today's sentences (the audit's "three short points" would have been a rewording, which waits for the legal review); the consent choices are stacked radio choices, not `OptionCard`s, because a choice that is ticked and can be changed is a radio, not a button that moves on; Gender and Blood group stay drop-downs. Not checked: a real phone, a screen reader, the hosted site | — | Done; step 15 follows |
| U15 | UI/UX second round, step 15 (owner go-ahead 26 Dec; no API change): getting started list. Overview opens, for the circle's administrator while online, with a card of four items (`StartChecklist.tsx`, rules in `first-run-rules.mts`): add emergency contacts, add a medicine, invite family or a caregiver, plan a handover. Each ticks itself from the records already loaded and has a button that goes and does it; `Medications` and `Handovers` take `startCreate` to open on their add forms. Progress in words and a bar; "Hide the list" folds it to one line; gone when all four are done. An item seen done is remembered on the device (local storage, per person and circle: a folded flag and item ids only). Tests: `tests/first-run-rules.test.mjs` and `tooling/e2e/start-checklist.spec.mjs` (new) | — | Merged into `production-foundation` on 26 Dec 2026 (PR #24, merge `d2c06ce`, code at `19a7a0b`); not deployed. Evidence 26 Dec 2026 on `19a7a0b`: Candidate preflight 51978769852 passed (572 unit tests, 12 of them new; coverage 82.30 / 94.99 / 87.67); CareCircle quality 51978797151 passed (296 mocked-browser tests on desktop and mobile, 10 new); offline full regression 51978793876 completed: integration 13 passed, business journeys 44 of 44, identity lifecycle 5 of 5, mocked browser 591 of 591 in four engines (36.7 minutes), live journeys 7 of 9 on each screen size, server log check ok (1,226 lines). It ends FAIL only on the six stale cases. Differences from the plan: the contacts button reads "Set up contacts" (an "Add contacts" beside the editor's "Add contact" confused the tests and would confuse people); the list is folded, not dismissed. Limits: on a second device a completed first handover or a stopped only medicine shows as "to do" again, because ticks come from open handovers and current medicines; a server-side answer would need an API change. Not checked: a real phone, a screen reader, the hosted site | — | Done; step 16 follows in two parts |
| U16a | UI/UX second round, step 16 part 1 of 2 (owner go-ahead 26 Dec; backend change, REST 2.23.0): invitation rules on the server. A code to share needs no email address and every use of it is a join request an admin approves or rejects, also with one use. Invite by email takes 1 to 10 addresses; each gets its own bound one-use invitation that joins without approval; all or none. The server emails each invited person separately after the invitations are stored (`invitationEmail`, `createInvitationMail` in `email.mts`): inviter's display name, circle name, role, link with the code in the fragment, the code; the answer says what became of each email. The invited address is kept encrypted with the invitation (`protectInviteEmail`) and shown in full to admins (`Invite.email`). One care receiver per circle: new 409 `CARE_RECIPIENT_EXISTS` on creating an invitation, changing a role and approving a request (`invitation-rules.mts`). `docs/01`, `docs/03` and `docs/04` updated. Tests: `tests/invitation-rules.test.mjs` (new), additions to `tests/email.test.mjs`, `tests/invite-crypto.test.mjs`, `tests/privacy-fulfilment.test.mjs`; `qa/business-journeys.test.mjs` QA-BIZ-14 to 17; `qa/contract-boundaries.test.mjs` | — | Merged into `production-foundation` on 27 Dec 2026 (PR #25, merge `65c8dab`, code at `b1017fb`); not deployed. Evidence 26 Dec 2026 on `b1017fb`: Candidate preflight 51985660371 passed (597 unit tests, 25 of them new; coverage 82.47 / 95.08 / 87.83); CareCircle quality 51985691504 passed (296 mocked-browser tests on desktop and mobile); offline full regression 51985689637 completed: business journeys 48 of 48 against a real database, with the four new ones (QA-BIZ-14 to QA-BIZ-17) passing; integration 13 passed; the contract boundary test for the invitation request passed; identity lifecycle 5 of 5; mocked browser 592 of 592 in four engines (34.5 minutes); live journeys 7 of 9 on each screen size; server log check ok (1,274 lines). It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). The screens are unchanged in this part: the existing invite form still works under the new rules (one use with an address, or several uses without). Split from the plan: step 16 is built in two parts, the server rules here and the Team page, the invite dialog and invitation links on the screen in part 2. Owner's answers of 27 Dec 2026: the place of a `SELF` creator who has left the circle counts as open again (confirmed); no limits in the app yet (see U16a-1). Not checked: a real email through the provider (QA runs have none), the email as a mail app shows it, the hosted site | — | Done; U16a-1, then step 16 part 2 |
| U16a-1 | Invitation limits removed (owner decision 27 Dec 2026: no restrictions in the app yet; backend change, REST 2.23.1). The two limits added in U16a are gone with their counters: 20 pending invitations a circle (422 `GROUP_CAPACITY_REACHED`) and 40 invited addresses a day per administrator and per circle (429 `RATE_LIMITED`). One request carries up to 50 addresses instead of 10: the size of a request, not a limit on people. `docs/01`, `docs/03`, `docs/04` updated; `docs/04` names what this leaves open before real users. Tests: `tests/invitation-rules.test.mjs`, `qa/contract-boundaries.test.mjs` | — | Merged into `production-foundation` on 27 Dec 2026 (PR #26, merge `b89d19e`, code at `3c2b807`); not deployed. Evidence on `3c2b807`: Candidate preflight 51993164538 passed (597 unit tests; coverage 82.53 / 95.08 / 87.86); CareCircle quality 51993169304 passed (296 mocked-browser tests on desktop and mobile); offline full regression 51993166655 completed: the contract test for the invitation request passed (50 addresses accepted, 51 refused); business journeys 48 of 48 with QA-BIZ-14 to QA-BIZ-17; integration 13 passed; identity lifecycle 5 of 5; mocked browser 591 of 591 in four engines (36.2 minutes); live journeys 7 of 9 on each screen size; server log check ok (1,274 lines). It ends FAIL only on the six stale cases. Unchanged: the sending account's daily email quota, one care receiver per circle, and the bounds from before step 16 (1 to 10 uses of a shared code, 100 members, 100 waiting join requests). Not checked: a request of 50 addresses against a real email provider (how long it takes, the provider's own rate limit) | — | Done; step 16 part 2 follows |
| U16b | UI/UX second round, step 16 part 2 of 2 (owner go-ahead 27 Dec; no API change): the Team page and invitation links. `Team.tsx` replaces `TeamManagement`: one page (Care team, Join requests, Invitations), every form in a dialog, five browser pop-ups replaced by questions that name the consequence, Reject asks too. `InviteDialog`: who and how (a code or link to share, for one person or several, with no email address; or invite by email with one or more addresses), then the link and code with Copy and Share, or each address with what became of its email. `MemberRoleDialog`, `MemberCard`, `InviteCard`, `JoinRequestCard`; rules in `team-rules.mts` (labels, tones, actions, the care recipient's place, the invitation request, refusals in words). Invitation links: `#invite=<code>` taken out of the address, kept for the tab, used after sign-in with one press (`join-rules.mts`, `RedeemInvite`, `main.tsx`). `docs/04` and `docs/05` updated. Tests: `tests/team-rules.test.mjs` (new), additions to `tests/join-rules.test.mjs` and `tests/app-mode.test.mjs`; `tooling/e2e/team.spec.mjs` (new); `auth.spec.mjs`, `real-flow.spec.mjs`, `start-checklist.spec.mjs` updated | — | Merged into `production-foundation` on 27 Dec 2026 (PR #27, merge `76c0405`, code at `043f46a`); not deployed. Evidence 27 Dec 2026 on `043f46a`: Candidate preflight 51998436517 passed (616 unit tests, 19 of them new; coverage 83.10 / 95.21 / 88.21); CareCircle quality 51998468264 passed (330 mocked-browser tests on desktop and mobile, 34 of them new); offline full regression 51998465265 completed: mocked browser 660 tests in four engines, 659 passed at once and 1 passed on its second attempt (41.3 minutes of the stage's 60); integration 13 passed; business journeys 48 of 48; identity lifecycle 5 of 5; live journeys 7 of 9 on each screen size; server log check ok (1,274 lines). It ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01). The test that needed a second attempt is `start-checklist.spec.mjs`, "the list can be folded away and brought back…", on mobile Chromium: it ran into the 30-second test limit once. It is not a Team test; repeated 40 times locally on this code it passed 40 times. The run's stored details could not be downloaded from the assistant's workspace, so where it stalled is not known. Differences from the plan: Join requests are placed before Invitations; opening an invitation link asks for one press on "Join circle" and does not join by itself; the join screen names neither the circle nor the inviter (the server has no request that describes an invitation before it is used; the email names both); no count on the sidebar's Team item (navigation counts are v1.2 step 20); the Invite dialog is one form and a result, not a wizard with a stepper. Limits: when the connection is lost altogether the app goes offline and an unconfirmed team change is not kept (unchanged behaviour); the two admin lists are read again on Refresh, after a change and when the window is returned to, not on a timer. Not checked: a real phone (the share sheet, a link opened from a mail app), a real invitation email end to end, a screen reader, the hosted site | — | Done; step 17 follows. The differences listed in this row were put to the owner on 27 Dec and merged as built, without a separate answer |
| U17 | UI/UX second round, step 17 (owner go-ahead 27 Dec; no API change): Sync as a header chip and drawer. `SyncStatus.tsx` (`SyncChip`, `SyncDrawer`) and `sync-rules.mts`: the chip says Saved, Offline, how many are waiting, or Needs you; the drawer names a change that was not confirmed by its record and an offline dose action by its medicine, with Try again, Discard (asks first), Send now, "Last updated" and Check for updates. `main.tsx`: Sync removed from the menu; the drawer opens by itself when a change is held; the open page is paused (not drawn) until it is settled; the "Last confirmed snapshot" line removed; two browser pop-ups replaced. `offline-rules.mts`: offline pages are Overview, Medications, Team. `docs/01`, `docs/04`, `docs/05` updated. Tests: `tests/sync-rules.test.mjs` (new), `tests/offline-rules.test.mjs`, `tests/shell-rules.test.mjs`; `tooling/e2e/unconfirmed-request.spec.mjs`, `auth.spec.mjs`, `shell.spec.mjs`; live `qa-foundation.spec.mjs`, `workflow.spec.mjs` | — | Merged into `production-foundation` on 27 Dec 2026 (PR #28, merge `be1c85f`, code `3587470`); not deployed. Evidence 27 Dec 2026 on `3587470`: Candidate preflight 52052645887 passed (623 unit tests, 7 of them new; coverage 83.33 / 95.26 / 88.32); CareCircle quality 52052649712 passed (338 mocked-browser tests on desktop and mobile, 8 of them new); offline full regression 52052697593 completed and ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01): mocked browser 676 of 676 in four engines (34.6 minutes of the stage's 60), business journeys 48 of 48, live journeys 7 passed and 2 failed (the two stale ones) on each screen size; the two live tests rewritten for the drawer passed on both. The first push (`756f5fd`) failed the format check only: two import lines in `tests/offline-rules.test.mjs` had been rewritten by a newer Prettier than the pinned 3.6.2. Differences from the plan: on a phone the chip is its icon alone (no room for words beside the recipient's name); the page is paused in place instead of the person being moved to a Sync page; the drawer also offers "Check for updates". Limits: only a checklist change survives a reload (unchanged); a change is named from the records on screen, so one whose record is not loaded is named by its kind only. Not checked: a real phone, a screen reader, the hosted site | — | Done; step 18 follows |
| U18 | UI/UX second round, step 18 (owner go-ahead 27 Dec; no API change): Timeline. `Timeline.tsx` (`CareTimeline`, `TimelineCard`, `TimelineIcon`, note dialog) and `timeline-rules.mts`: entries grouped by day on the circle's clock (Today, Yesterday, the date in full) under a heading that stays in view; a card shows the time alone (today: also how long ago), an icon and tint per kind of entry, "Recorded by" only when somebody is named, no title line on a note; "Add a note" opens a dialog (admins and family members); filters behind a counting "Filters" button on phones; placeholders on the first load and entries kept, dimmed, while a filter loads; three empty states (failed load, no match, nothing yet). The Audit trail card is removed from the page; the server records as before and `GET /groups/{groupId}/audit-logs` is unchanged and no longer requested by the app. `CareModules.tsx` now holds only the notification inbox; `ListControls.tsx` takes `id` and `collapsed`. `docs/01`, `docs/05`, `app/README.md` updated. Tests: `tests/timeline-rules.test.mjs` (new, 8); `tooling/e2e/timeline.spec.mjs` (new, 6 on each screen size); `tooling/e2e/shell.spec.mjs` | — | Merged into `production-foundation` on 27 Dec 2026 (PR #29, merge `b025ebf`, code `0935f9e`); not deployed. Evidence 27 Dec 2026 on `0935f9e`: Candidate preflight 52057961523 passed (631 unit tests, 8 of them new; coverage 83.50 / 95.27 / 88.46); CareCircle quality 52057965277 passed (350 mocked-browser tests on desktop and mobile, 12 of them new); offline full regression 52061976423 (on `6aa81c5`, the same app code as the merge; two earlier runs were stopped when the branch got new commits) completed and ends FAIL only on the six stale cases (QA-AUTH-WRITE for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01): business journeys 48 of 48, live journeys 7 passed and 2 failed (the two stale ones) on each screen size; mocked browser 700 tests in four engines, 697 passed at once and 3 passed on their second attempt, in 51.5 minutes of the stage's 60 on a slow runner (34.6 minutes for 676 tests earlier the same day). The three: `logging.spec.mjs` "when drawing the app fails…" on desktop and mobile Chromium, and `start-checklist.spec.mjs` "the list can be folded away…" on desktop WebKit, which ran out of time opening the page; none is a Timeline test. One failure on the way: on `158e1d6` CareCircle quality 52056898161 failed one new test on both screen sizes, because Chromium on the runner writes "Tuesday 22 December 2026" where Node and the local Chromium write "Tuesday, 22 December 2026"; the heading and the day are now put together from date parts, so every browser writes the same text. Owner's answers, 27 Dec: Activity type stays a drop-down list (chips for the ten kinds were built after the merge on the step's branch, found too crowded and taken out again; they never reached `production-foundation`); "Coordination note" accepted. Not in this step: an entry does not open its record (v1.2 step 22). Not checked: a real phone, a screen reader, the hosted site | — | Done; v1.1 complete. v1.2 starts with step 19 |
| U19 | UI/UX v1.2, step 19 (owner go-ahead 27 Dec; no API or contract change; one server change, the notification email's text): page addresses. `route-rules.mts` (addresses to and from routes, tab titles) and `use-page-address.ts` (the address bar and the browser's history): every page of a care circle, one handover on its own, the Settings sections and the create and join views have an address after "#"; a reload comes back to the open page; Back and Forward move between pages and circles; a link opens its page, also through sign-in, with its circle opened directly; the tab is titled with the page; a page reached through the browser puts focus on its title. Back closes an open dialog first (it asks before unsaved text is lost) and is refused while a save runs or a change is held; an address that names nothing is ignored and not kept in the history; a circle of another account and an unreadable handover say so; after any sign-out (signed out, withdrawn, run out) the address is gone and the next sign-in starts on Overview, while a link opened signed out is kept (owner decision 27 Dec). An accepted invitation opens the circle that was joined, not the one that was open (owner decision 27 Dec; `Groups.tsx` `onJoined`, `main.tsx` `circleJoined`). `main.tsx`: route from state, `showRoute`, the link's circle preferred when circles load, a held change's page restored after a reload. `Handovers.tsx`: "Opened from a link" heading. `docs/04` ("Page addresses": ids and page names only, never sent to the server), `docs/05`. Server (owner decision 27 Dec): `notification-links.mts` and `notification-email.mts`: each line of the notification email links to the page it is about (a handover on its own, Medications, Team), the email closes with a link to Notifications, at most 20 lines are listed; links hold ids and page names only. QA: the four-browser stage gets 75 minutes (was 60) and the regression job 110 (was 90). Tests: `tests/route-rules.test.mjs` (new, 7); `tests/notification-email.test.mjs` (3 new: every address the server writes is read back with the screen's parser); `qa/integration.test.mjs` QA-NOTIFY-01 (the link in a sent email); `tooling/e2e/page-addresses.spec.mjs` (new, 10 on each screen size); `unconfirmed-request.spec.mjs`, `team.spec.mjs`, `emergency-card.spec.mjs` and live `workflow.spec.mjs`, `qa-foundation.spec.mjs` updated where a reload used to land on Overview | — | Merged into `production-foundation` on 27 Dec 2026 (PR #30, merge `593d84d`, code `fb58bb9`); not deployed. Evidence 27 Dec 2026 on `fb58bb9`: Candidate preflight 52076432364 passed (641 unit tests, 10 of them new; coverage 83.78 / 95.36 / 88.60); CareCircle quality 52076435738 passed (372 mocked-browser tests on desktop and mobile, 20 of them new); offline full regression 52076432739 completed after the merge: the database test of the email link (QA-NOTIFY-01) passed, business journeys 48 of 48, live journeys 7 passed and 2 failed (the two stale ones) on each screen size with both changed live tests passing; besides the six stale cases it failed six mocked-browser tests, three in Firefox and three in WebKit (738 of 744 passed, 33.3 minutes). A diagnostic run in three engines (branch `qa/diag-history-engines`, run 52082272736) showed both to be the test engines, not the app: under Playwright, Firefox's `page.reload()` on an address with a "#" part is a new navigation that adds a history entry and loses its state, while `location.reload()` is a true reload; and WebKit hangs or crashes on any reload after Back or Forward, also on a page with no app code. Repaired in step 20's branch (`74f2693`): a shared `reload` step that reloads like the browser's button, and no reload after Back or Forward; the six tests and the menu tests then passed in Firefox and WebKit (run 52083164339, 162 of 162). Real Safari and Firefox were not tried by hand. Found while building and fixed before the first push: an address that names nothing left an entry in the history; after signing out the next sign-in opened the page of the session before. Owner's answers, 27 Dec: every sign-in after a sign-out starts on Overview; an invited person who is already a member elsewhere lands in the invited circle (both built in `2d99030`); the notification email opens the exact page (built in `fb58bb9`). Not part of an address: the Doses / Medicines view and its day, filters, an open document preview, the handover details panel. Not checked: a real phone's Back button, a screen reader, the hosted site | — | Done; step 20 follows |
| U20a | UI/UX v1.2, step 20 part 1 of 2 (owner go-ahead 27 Dec; no API change): the workspace menu. `WorkspaceNav.tsx` and `nav-rules.mts`: an icon for every page; on a phone a bar fixed to the bottom of the screen with Overview, Handovers, Medications, Vault and "More", which opens a sheet with Timeline and Team and is the marked item while one of them is open; for the circle's administrator a count of waiting join requests on Team (and on "More"), "9+" beyond nine, read out after the item's name. `main.tsx`: the count is read with every fresh snapshot (`GET /groups/{id}/redemptions?limit=10&status=PENDING_APPROVAL`, administrators only, best effort); no page is marked while Settings or the create or join view is in front; the menu is disabled until a circle is open. `ui/Icon.tsx`: `home`, `pill`. `docs/05`. Tests: `tests/nav-rules.test.mjs` (new, 4); `tooling/e2e/shell.spec.mjs` (3 new); `goTo` in `shell-actions.mjs`, used where tests open Timeline or Team (`timeline`, `team`, `auth`, `real-flow`, `page-addresses`, live `qa-foundation`) | — | Merged into `production-foundation` on 27 Dec 2026 (PR #31, merge `4caa700`, code `74f2693`); not deployed. Evidence 27 Dec 2026 on `74f2693`: Candidate preflight 52083161402 passed (645 unit tests, 4 of them new; coverage 83.86 / 95.39 / 88.65); CareCircle quality 52083165150 passed (382 mocked-browser tests on desktop and mobile, 10 of them new: 6 for the menu, 4 from the repair of step 19's tests); the menu, address, team and timeline tests passed in Firefox and WebKit (run 52083164339, 162 of 162); offline full regression 52083838755 finished: it ends FAIL only on the six stale cases (QA-AUTH-WRITE ×3, QA-DB-01, QA-VIS-01, QA-ORDER-01); mocked browser 764 tests in four engines, 763 passed at once and 1 passed on its second attempt (`recovery-codes.spec.mjs`, "setting up the first authenticator hands out recovery codes", desktop WebKit; not a menu test), in 28.9 minutes of the stage's 75; no Firefox or WebKit failure in the address, menu, team or timeline tests; live journeys 7 of 9 on each screen size, with the menu loop on the phone's bottom bar passing. Found on the way: on a phone the open circle list now covers the page title, which one test used as the place to click outside it. For the owner to confirm: which four pages are on the bar; the count is for join requests only. Not checked: a real phone (the bar above the home indicator, and with the keyboard open), a screen reader, the hosted site | — | Owner: confirm the four pages on the bar and the count; part 2 is row U20b |
| U20b | UI/UX v1.2, step 20 part 2 of 2 (owner go-ahead 27 Dec; no API change): filters open as a sheet on phones. `ui/FilterPanel.tsx` (new): one "Filters" button that counts the filters in use; on a phone (740 px and below, `ui/use-narrow-screen.ts`) it opens the controls in a sheet from the bottom with "Show results"; on a wide screen the controls are on the page, or folded under the button (doses). Used by `Handovers.tsx`, `Medications.tsx`, `Timeline.tsx` and `Vault.tsx`; it replaces three separate buttons, their state and their styles, and `ListControls` loses `id` and `collapsed`. Vault on a phone: "Search title" stays on the page; Category, Sort by and "Archived records" are in the sheet (`vaultFilterCount` in `document-rules.mts`). Wide screens are unchanged. `docs/05` ("Filters on a phone"). Tests: `tests/document-rules.test.mjs` (1 new); `tooling/e2e`: `handovers` (filter test rewritten: sheet, count, focus, Escape, turning to a wide screen), `timeline` (rewritten: sheet, Back closes it), `medications` (rewritten for both sizes), `vault` (1 new for the phone; three tests open the sheet), `auth`, `shell`; shared steps `openFilters` and `closeFilters` in `shell-actions.mjs`; the handovers mock now filters by status and overdue | — | Merged into `production-foundation` on 27 Dec 2026 (PR #32, merge `b0cd067`, code `0f1b90c`); not deployed. Evidence 27 Dec 2026 on `0f1b90c`: Candidate preflight 52087426377 passed (646 unit tests, 1 new; coverage 83.86 / 95.39 / 88.66); CareCircle quality 52087448947 passed (384 mocked-browser tests on desktop and mobile); offline full regression 52087493653 finished: it ends FAIL only on the six stale cases (QA-AUTH-WRITE ×3, QA-DB-01, QA-VIS-01, QA-ORDER-01); mocked browser 768 of 768 in four engines at the first attempt (26.1 minutes of the stage's 75), the filter sheet included in Firefox and WebKit; live journeys 7 of 9 on each screen size. Not checked: a real phone, a screen reader, the hosted site | — | Owner: confirm the Vault's category chips inside the sheet on a phone; step 21 (Overview as a "Today" page): design proposal sent 27 Dec, waits for the owner's answer |
| U21 | UI/UX v1.2, step 21 (design agreed with the owner 27 Dec; no contract change; two small server changes): Emergency card and contact editor, on the owner's decision of 27 Dec: `EmergencySummary.tsx` replaces the long SOS card with the name and age, three facts, the first two contacts of the Emergency view's order with one button each for the default number (`firstToCall` in `emergency-rules.mts`), "See all contacts" and what is missing; the contact editor in `Groups.tsx` gets "Move up" / "Move down" and "Make default" (`moveContact`, `withDefaultNumber` in `contact-rules.mts`; `PhoneField` `onDefault`); server rule `retainContactConfirmation` keeps a confirmation when only the default number or the order changes; `docs/02`. Tests for this part: 5 new unit tests (`contact-rules`, `emergency-rules`, `contact-confirmation`); `tooling/e2e/emergency-contacts.spec.mjs` (new, 3); 4 new in `emergency.spec.mjs`; `recipient-profile` and `circle-creation` rewritten for the short card. Further: Overview as a "Today" page. Server, on the owner's decision of 27 Dec: the snapshot holds the open handovers of today and the six days after it on the care circle's clock, worked out at every read (`server/snapshot-window.mts`, used by `GET /groups/{id}/snapshot`), in place of "to the end of the calendar week"; `docs/01`, `docs/03`, `docs/04`. `Today.tsx` and `today-rules.mts`: title "Today" with the care circle's date; "Needs attention" (overdue handovers, handovers waiting for this person's answer, doses not marked in time, unassigned handovers due today or tomorrow for administrators and family members, join requests for the administrator; five lines at most); "Today's medicines" with the day's progress, the next dose recorded in place through the dialog Medications uses, and the doses after it; "Handovers next 7 days" with the next three; Vault and Team as links with counts. The three bare counters and their styles are removed. `main.tsx`: the page's links (`openFromToday`). `docs/05` ("Today page"). Tests: `tests/today-rules.test.mjs` (new, 8); `tests/snapshot-window.test.mjs` (new, 4); `qa/integration.test.mjs` (the snapshot test checks a handover just inside the seven days, one just outside and a cancelled one; runs in the full regression only); `tooling/e2e/today.spec.mjs` (new, 8); the offline test in `auth.spec.mjs` extended; 57 places in 22 browser and live test files wait for the heading "Today" in place of "Care overview"; `start-checklist.spec.mjs` measures against the new cards | — | Merged into `production-foundation` on 27 Dec 2026 (PR #33, merge `640f7a8`, code `039dcb7`); not deployed. Evidence 27 Dec 2026 on `039dcb7`: Candidate preflight 52101363364 passed (663 unit tests, 17 new; coverage 84.33 / 95.27 / 88.93); CareCircle quality 52101370149 passed (414 mocked-browser tests on desktop and mobile, 30 new); offline full regression 52101377022 finished after the merge: it ends FAIL only on the six stale cases (QA-AUTH-WRITE ×3, QA-DB-01, QA-VIS-01, QA-ORDER-01); the database test of the seven-day window passed; mocked browser 828 of 828 in four engines at the first attempt (31.9 minutes of the stage's 75); live journeys 7 of 9 on each screen size. Confirmed by the owner on 27 Dec: ambulance contacts always come first; the card is called "Handovers next 7 days" and covers today and the six days after. Not checked: a real phone, a screen reader, the hosted site | — | Step 22 is row U22 |
| U22 | UI/UX v1.2, step 22 (owner go-ahead and design decision 27 Dec; no API change): timeline entries open their record. `timeline-rules.mts` `entryTarget`: handover, medicine and document entries lead to their record, member entries to Team, a note and the circle's creation nowhere; `Timeline.tsx`: one button per entry, named with its entry. `route-rules.mts` `recordPages`: a medicine and a document have an address of their own, like a handover. `care-common.tsx` `useFocusedRecord` (moved out of `Handovers.tsx`): the record read by its id and shown in a panel above the list on `Handovers.tsx`, `Medications.tsx` (Medicines view) and `Vault.tsx`; a document opens as its card, its content is not read (owner decision). `main.tsx`: one focused record for the open page (`openFromTimeline`, `closeFocus`). `docs/04` (a document's address reads its record only), `docs/05`. Tests: `tests/timeline-rules.test.mjs` (1 new), `tests/route-rules.test.mjs` (two tests widened to the three record pages); `tooling/e2e/timeline.spec.mjs` (2 new) | — | Merged into `production-foundation` on 27 Dec 2026 (PR #34, merge `dcd05d0`, code `1b17d4c`); not deployed. Evidence 27 Dec 2026 on `1b17d4c`: Candidate preflight 52106517718 passed (664 unit tests, 1 new; coverage 84.38 / 95.26 / 88.95); CareCircle quality 52106539594 passed (418 mocked-browser tests on desktop and mobile, 4 new); offline full regression 52106537100 finished with only the six known stale cases (QA-AUTH-WRITE ×3, QA-DB-01, QA-VIS-01, QA-ORDER-01): 831 mocked-browser tests passed and 5 passed on retry (the start-checklist fold test timed out at 30 s in all four browsers, now given 90 s in step 23's pull request; one logging test in Chromium); live stages 7 passed, 2 failed (stale) on desktop and mobile. All screen decisions for steps 22 to 28 were settled with the owner on 27 Dec (project doc `claude/v1.2-design-decisions.md`); step 27 is on hold. Not checked: a real phone, a screen reader, the hosted site | — | Step 24 is row U24; step 23 follows it |
| U22a | Join-request notifications name the applicant (owner request 27 Dec 2026; no schema change): `notification-visibility.mts` reads the name for administrators while the request is pending; `notification-text.mts` wording; `docs/03`, `docs/05`. Tests: `notification-flow`, `notification-text` extended | — | Unit tests run locally; not deployed | — |
| U24 | UI/UX v1.2, step 24 (owner approved the style from three samples on 27 Dec and asked that Overview stay unchanged; built before step 23 at the owner's request; no API change): drawings on empty pages. `ui/EmptyPicture.tsx` (new): nine line drawings on the Care ring (handovers, medicines, doses, documents, timeline, team, invitations, no-match, failed), decorative, colours from tokens; `ui/EmptyState.tsx` takes `picture` in place of `icon`; every empty page in `Handovers.tsx`, `Medications.tsx`, `Vault.tsx`, `Timeline.tsx`, `Team.tsx` names its drawing. `docs/05`. Tests: drawing checks in `tooling/e2e/timeline.spec.mjs` and `vault.spec.mjs` | — | Merged into `production-foundation` on 27 Dec 2026 (PR #35, merge `56184d1`, code `4f15feb`); not deployed. Evidence 27 Dec 2026 on `4f15feb`: Candidate preflight 52110338525 passed (664 unit tests); CareCircle quality 52110365449 passed (418 mocked-browser tests on desktop and mobile); offline full regression 52110363530 finished with only the six known stale cases (QA-AUTH-WRITE ×3, QA-DB-01, QA-VIS-01, QA-ORDER-01): 829 mocked-browser tests passed and 7 on a second try (`start-checklist` fold test and `logging` crash-screen test, none an empty-page test); live journeys 7 of 9 on each screen size. The "Invite family" prompt of this step exists since step 16. Not checked: a real phone, a screen reader, the hosted site | — | Step 23 is row U23 |
| U23 | UI/UX v1.2, step 23 (owner decision 27 Dec: shown on screen and "Save as image"; built after step 24 at the owner's request; no API change): invitation QR codes. `InviteQr.tsx` (new): the QR code of a code-to-share's link with "Save as image" (canvas, `care-circle-invitation.png`); `invite-qr.mts` (new): only this app's invitation link is encoded (complete code, own origin, https or local http), the picture's size and its two lines; `qr-matrix.mjs` (new): the QR encoder, now shared with `mfa-qr.mjs`. `InviteDialog.tsx`: the code panel shows the QR code for a code to share, in the result and under "Share code", not for an invitation by email. `docs/04`, `docs/05`. Tests: `tests/invite-qr.test.mjs` (new, 4; read back with `jsqr`); `tooling/e2e/team.spec.mjs` (QR code, download name, none for email) | — | Merged into `production-foundation` on 27 Dec as pull request #36 (merge `c9b8b09`); not deployed. Evidence: candidate preflight 52113140612 (668 unit tests, 4 new, coverage 84.46 / 95.27 / 88.99) and quality 52113166594 (418 mocked-browser tests) passed on `de30268`; on `230d536` (the start-checklist test given 90 seconds) preflight 52116107203 passed; offline full regression 52113161705 finished with only the six known stale cases: 833 mocked-browser tests passed and 3 on a second try (`start-checklist` before its 90 seconds, `logging`), the QR code and "Save as image" passed in Firefox and WebKit; live journeys 7 of 9 on each screen size. Locally the QR package is replaced by a stand-in, so the drawn code was checked by CI's QR reader test only. Not checked: scanning with a real phone camera, a screen reader, the hosted site | — | Done; step 25 (dark mode) follows |
| U25 | UI/UX v1.2, step 25 (owner decision 27 Dec: a choice in Settings, Same as device, Light, Dark; no API change): dark mode. `theme.ts` and `theme-rules.mts` (new): the choice kept per device in `localStorage` `ovi.theme.v1`, applied as `data-theme` on `<html>` before the first frame, following the device and other tabs. `ThemeSetting.tsx` (new): Settings → Appearance, `#/settings/appearance`. `styles.css`: every literal colour moved onto a token; a dark set for every token (made darker on the owner's request the same day: canvas `#060a0c`, surface `#0d1316`), text at least 4.5:1 on its surfaces, emergency red kept with white text. Care ring mark drawn inline (`OviMark`). Tests: `tests/theme-rules.test.mjs` (5), section lists in `shell-rules` and `route-rules` tests; `tooling/e2e/appearance.spec.mjs` (4 per screen size); live QA-UI-06 `dark-mode.spec.mjs` with axe checks in dark mode on every page. Docs: `docs/04` (what the device keeps), `docs/05` (Dark mode). | — | Merged into `production-foundation` on 27 Dec as pull request #37 (merge `358a8e5`, code `dacd964`); not deployed. Evidence on `dacd964`: candidate preflight 52120535309 (673 unit tests, 5 new) and quality 52120541010 (426 mocked-browser tests, 8 new) passed; offline full regression 52120536205 finished: live journeys 8 of 10 on each screen size, so the new QA-UI-06 (axe with colour contrast on the sign-in screen, the six pages, the Emergency view and Settings in dark mode) passed on desktop and mobile; mocked browser 851 of 852, the one failure being `appearance.spec.mjs` in WebKit, where the page crashed on loading again straight after a reload (a WebKit-under-Playwright fault seen in step 20; the test now signs in on the screen already shown, in step 28's pull request); QA-BIZ-04 (two simultaneous invitation accepts, one answering 503) failed once, the intermittent case noted since step 1; otherwise only the six known stale cases. Locally the full Chromium suite passed (416) and a contrast scan of seven screens in both modes found nothing under the minimum. Not checked: a real phone, a screen reader, the hosted site | — | Done; step 26 (7-day medicine view) follows |
| U26 | UI/UX v1.2, step 26 (owner decisions 27 Dec: the last seven days ending today with "Earlier" and "Later"; one new summary request on the server; backend change, REST 2.24.0): the Week view on Medications. New `GET /groups/{groupId}/dose-summary?end=` (`server/dose-summary-rules.mts` and the route in `server/medications.mts`): seven calendar days on the circle's clock, per day for the circle and per medicine and day, scheduled doses as marks in time order, cancelled and as-needed doses counted; medicines current in the window or with a dose in it; at most 5,000 records, 200 medicines, 48 marks a day, `truncated` beyond; every active member, nothing recorded. Contract: path and four schemas (`DoseSummary`, `DoseSummaryDay`, `DoseSummaryMedicine`, `DoseSummaryMedicineDay`); `api-types.ts` regenerated; traceability 92 operations. Screen: `DoseWeek.tsx` and `dose-week-rules.mts` (new): the heading, the progress line, a legend, one card per medicine with seven day boxes named in words; pressing a day opens it on Doses. Tests: `tests/dose-summary-rules.test.mjs` (7), `tests/dose-week-rules.test.mjs` (5); database test QA-WEEK-01 in `qa/integration.test.mjs`; `tooling/e2e/medications.spec.mjs` (3 new); live QA-UI-03 opens the Week view against the real server with an accessibility check. Docs: `docs/03` (REST 2.24.0), `docs/05` (Week view). | — | Merged into `production-foundation` on 27 Dec as pull request #38 (merge `636d08e`, code `746080c`); not deployed. Evidence on `746080c`: candidate preflight 52124245307 (685 unit tests, 12 new, the server tests included; contract types check passed) and quality 52124248876 (432 mocked-browser tests) passed; offline full regression 52124246801 then found a defect the mocked tests could not: the real summary answered 503, because each medicine left the rules as `id` while the contract names it `medicationId`, so the response check refused it (QA-WEEK-01, QA-API-03 for `get_groups_groupId_dose_summary` and the Week step of live QA-UI-03 failed). Pull request #39 was merged before the fix reached it, so the fix comes in the follow-up pull request #40 (`qa/preflight-summary-fix`; `dose-summary-rules.mts` returns `medicationId`; the unit test now checks the field). Regression 52134352334 on `24c9c03`, the fix on step 28's code, passed QA-WEEK-01, QA-API-03 for `get_groups_groupId_dose_summary` and the Week step of live QA-UI-03. The same run's other failures: `appearance.spec.mjs` in WebKit (the reload crash, fixed in step 28's pull request) and the six stale cases; traceability counted 92 operations. Not checked: a real phone, a screen reader, the hosted site | — | Done; step 28 follows |
| M1 | Medicine edits and doses ahead (owner rules, 27 Dec 2026; backend change, REST 2.25.0). Editing a medicine no longer cancels its upcoming doses and creates new ones: only doses still Scheduled are updated, and only where the edit concerns them (`doseChanges` in `app/server/schedules.mts`). Saving without a change leaves the doses and the revision alone. Doses are created 168 hours ahead instead of 48; later days show planned doses (`GET /groups/{groupId}/planned-doses`). A dose an edit left alone or moved is still reminded of. Tests: `tests/schedules.test.mjs`, `tests/dose-reminders.test.mjs`, `tooling/e2e/medications.spec.mjs`, `qa/business-journeys.test.mjs` (QA-BIZ-06B) | — | Run locally on 27 Dec 2026; not deployed | — |
| P1 | Profile pictures (owner request and decisions 31 Dec 2026: each member's own picture; seen by fellow circle members and by the administrator on a join request; move and zoom; REST 2.26.0). Settings → Profile: choose or take a photo, fit it into a round frame, save; change and remove. The browser sends a 256 by 256 pixel JPEG; the server keeps only a small square JPEG without metadata, in the database (`profile_pictures`). `PUT`/`DELETE /account/picture`, `GET /users/{userId}/picture`; `pictureVersion` on `User`, `Member` and a waiting join request. Shown by `ui/Avatar.tsx` in the header, on Team and on handover cards. Account deletion removes the bytes; privacy export includes the picture. Tests: `tests/picture-rules.test.mjs`, `tests/picture-crop-rules.test.mjs`, `tests/privacy-fulfilment*.test.mjs`, `tooling/e2e/profile-picture.spec.mjs`, `qa/integration.test.mjs` (QA-PICTURE-01) | — | Local browser suite passed on 31 Dec 2026 (450 tests, two screen sizes); server unit and database tests run in CI only. Not deployed; not checked on a real phone | — |
| U25b | Dark mode colours, third set (owner request 31 Dec 2026: the dark colours looked dull; GitHub's dark theme named as the look to aim for; no API change). Values of the dark tokens only: page `#0a0d12`, cards `#151b23`, visible borders, whiter text, a brighter teal `#2fc7b6`, status colours with more colour (green for taken and done). Light mode untouched. Tests: `tests/theme-rules.test.mjs`, `tooling/e2e/appearance.spec.mjs`; live QA-UI-06 (axe, contrast included) runs in the full regression | — | Local: contrast scan of seven screens at two sizes clean on 31 Dec 2026; not deployed; not checked on a real phone | — |
| F1 | Fixes reported by the owner from a phone on the hosted site (31 Dec 2026; REST 2.25.1, no schema change). The bell's number is the number of unread entries in the list: unread updates on one handover count once (`inboxEntries` in `app/server/notification-visibility.mts`), as the panel and the Notifications page group them. The page behind an open dialog, drawer or full-screen view does not scroll (`app/src/ui/scroll-lock.mts`, used by the shared `Dialog`). Tests: `tests/notification-flow.test.mjs`, `tests/scroll-lock.test.mjs`, `tooling/e2e/shell.spec.mjs`, `qa/integration.test.mjs` (QA-NOTIFY-02) | — | Merged on 31 Dec 2026 as pull request #41 (`513d5cc`). Candidate preflight 52993660892 (702 unit tests) and quality 52993667366 (450) passed; offline full regression 52993721325 failed only on the six stale cases: QA-NOTIFY-02 passed, mocked browser 900 of 900 at the first attempt in four browsers, live journeys 8 of 10 on each screen size. Not deployed; not checked on a real phone | — |
| U28 | UI/UX v1.2, step 28 (owner decisions 27 Dec: only members whose role is care recipient; their menu is My day, Medicines, Family, with "Show the full app"; no API change): the simple view. `simple-view-rules.mts` and `use-simple-view.ts` (new): who gets it, the three pages and their names, page titles, the greeting, the choice of the full app kept per person, circle and device (`localStorage` `ovi.simple-view.v1:<user>:<circle>`). `MyDay.tsx` (new): in large type the next medicine with "I took it" and "I did not take it" (the recording dialog used everywhere, same request), the rest of today's medicines, the visits coming up (overdue ones left to the family), "Call family" with the first two contacts, "Open my emergency details". `CallList.tsx` (new) shared with the emergency card. `WorkspaceNav.tsx` takes a short list of pages with other names; the phone bar shares its width among them. `main.tsx`: the simple view on Overview, page titles, "Show the full app" under every page and "Back to the simple view" on Today. Tests: `tests/simple-view-rules.test.mjs` (5); `tooling/e2e/my-day.spec.mjs` (5 per screen size). Docs: `docs/04` (what the device keeps), `docs/05` (Simple view). | — | Merged into `production-foundation` on 27 Dec as pull request #39 (merge `a9006ee`, code `85dd34a`); not deployed. Evidence: candidate preflight 52129186011 (697 unit tests) and quality 52129191126 (448 mocked-browser tests) passed on `8c0d7bd`. Offline full regression 52134352334 on `24c9c03` (the merged code plus the summary fix): mocked browser 896 of 896 in four engines at the first attempt (36.4 minutes), `my-day.spec.mjs` and `appearance.spec.mjs` included in Firefox and WebKit; live journeys 8 of 10 on each screen size; traceability 93 operations. Besides the six stale cases it failed QA-API-03 for `get_groups_groupId_planned_doses` (added in `3dfb1c5`): the generic schema test calls every GET without query parameters, and this request requires `date`, so it answered 400; the test now gives a required date parameter today's date (pull request #40). On #40's code (`5c64d7f`) candidate preflight 52143543269 and quality 52143566330 (448) passed, and offline full regression 52143564435 failed only on the six stale cases: QA-API-03 passed for both `get_groups_groupId_dose_summary` and `get_groups_groupId_planned_doses`, QA-WEEK-01 passed, mocked browser 896 of 896 at the first attempt, live journeys 8 of 10 on each screen size. Not checked: a real phone, a screen reader, the hosted site | — | Done; v1.2 is complete apart from step 27 (on hold), once the follow-up is merged |
| G0 | Place picker, step 0 (owner decisions 31 Dec 2026 and 2 Jan 2027: Google Maps; prove the closed-off frame before anything is built on it; no API or contract change, no package added): temporary test pages at `/internal/maps-proof`, four cases (the plan, credentialless embedding, no embedding rule, open frame as a control). Removed again with G1 | — | Done, 2 Jan 2027: the closed-off frame works | PR #44 (merge `c20d8c8`): Candidate preflight 53270626130 and quality 53270702699 passed. On the hosted site with Google's real code, Chrome on Windows, step by step: in the closed-off frame under the app's policy and `require-corp` the map loads and draws, dragging it moves the pin, the position reaches the page, and the frame cannot read the page, saved data or cookies (cases 1 to 3 alike). Firefox and Safari: reported working by the owner. Limit found: with the browser key limited to the site, Places requests are refused inside the frame ("Permission denied on the service") and work in the open control frame; with the limit removed for a test every step of case 1 passed | The frame's set-up is recorded in `docs/04`, "Place search and the map frame". The search goes through the server (G1). Owner: keep the browser key limited to the site |
| G1 | Place picker, step 30 of the build sheet (owner go-ahead 2 Jan 2027; backend, REST 2.27.0, no package added, no screen change): place search through the server. `GET /groups/{groupId}/place-search/status`, `POST …/suggestions` and `POST …/details` for active members; Google's Places API (New) asked with `GOOGLE_MAPS_SERVER_KEY`, which no browser sees; nothing stored or logged about a search; 40 searches a minute and 500 a day per person; Google's answers checked and cut to size (`place-search-rules.mts`, `place-search.mts`, `places.mts`). The test pages of G0 are removed | — | Merged into `production-foundation` on 2 Jan 2027 (PR #45, merge `0c7531d`) | Candidate preflight 53276476058 and quality 53276478402 passed. `tests/place-search-rules.test.mjs` (5), `tests/place-search.test.mjs` (8, Google replaced by a stand-in), QA-PLACE-01 (search off without a key; runs in the full regression). Checked on the hosted site on 2 Jan 2027 after the deploy: the log shows `place_search` `on`, and one real search from a signed-in session returned five suggestions and the first one's address and position through the server | Owner: `GOOGLE_MAPS_SERVER_KEY` is set on Render; after the deploy one real search is to be checked on the hosted site. Next: step 29 (places with a pin, saved places) and step 31 (the picker and its map frame) |
| G2 | Place picker, step 29 part 1 (owner go-ahead 2 Jan 2027; backend and two forms, REST 2.28.0, no new request, no package added): places with a pin. A handover's place and the preferred hospital keep a Google place id and a pin; a person's pin is kept, Google's is served for 30 days from the server's own stamp (`server/place-rules.mts`); directions go to the pin (`app/src/map-links.mts`); the handover form and the circle profile keep a pin while the place's words are unchanged | — | Merged into `production-foundation` on 2 Jan 2027 (PR #46, merge `293eeb8`) | Candidate preflight 53279941098 and quality 53279944864 passed; offline full regression 53280130702 was started on the branch (result to be recorded with the next increment). `tests/place-rules.test.mjs` (7), `tests/map-links.test.mjs` (4 new), QA-PLACE-02 (against a real database). Not checked: a real phone's maps app | Next: step 29 part 2 (saved places, and the job that refreshes or removes a Google pin after 30 days), then step 31 (the picker and its map frame, with the Emergency view's directions) |
| G3 | Place picker, step 29 part 2 (owner go-ahead 2 Jan 2027; backend, REST 2.29.0, four new requests, no package added, no new screen): saved places per care circle (`server/saved-places.mts`: list for every member; add, change and remove for administrators and family members), and the job that refreshes a pin that came from Google from its 25th day and removes it when no fresh position can be had by the 30th (`server/place-pin-job.mts`, run with every reconcile pass; handovers, the preferred hospital and saved places) | — | In progress: candidate on `qa/preflight-saved-places` | `tests/place-pin-job.test.mjs` (5), `tests/place-rules.test.mjs` (9), QA-PLACE-03 (against a real database; runs in the full regression). Not checked: the job against the real database and Google | Next: step 31 (the picker and its map frame on the handover form and the preferred hospital, with the Emergency view's directions), then step 32 (saved places on the screen) |
| G4 | Place picker, step 31 part 1 (owner go-ahead 2 Jan 2027; backend, REST 2.30.0, one field, no package added, no new screen): the map's page at `/place-frame` in a closed-off frame (`server/place-frame.mts`), the app's policy allowing frames of its own pages only when the browser key is set, and `map` in the place-search status | — | Merged (pull request #48) | `tests/place-frame.test.mjs` (5), `tests/browser-security.test.mjs`, `tests/place-search.test.mjs`. Chromium with a stand-in for Google's code: the frame is held by the app's policy, has origin `null`, and its messages behave as specified. Not checked: Google's real code in this page, the hosted site | Owner: after the deploy the log shows `place_map` `on`. Next: step 31 part 2, the picker on the handover form and the preferred hospital, and the Emergency view's directions |
| G5 | Place picker, step 31 part 2a (owner decisions 2 Jan 2027: one box that searches and takes a pasted map link; "Use where I am now"; REST 2.31.0, one new request, one field on `Group`, no package added): the picker on the handover form (`src/PlacePicker.tsx`, `place-picker-rules.mts`), `POST …/place-search/link` (`server/map-link-rules.mts`), `Group.places`, `geolocation=(self)` | — | Merged (pull request #49), deployed and checked on staging on 2 Jan 2027 with Google's real map (search, choice, drag, a long Google Maps link; nothing saved) | `tests/map-link-rules.test.mjs` (6), `tests/place-picker-rules.test.mjs` (8), `tests/place-search.test.mjs` (2 new), `tests/handover-card-rules.test.mjs`, two browser tests in `tooling/e2e/handovers.spec.mjs`, QA-PLACE-01 extended. Full regressions of G2 and G3 (runs 53280130702 and 53282666083, 2 Jan): QA-PLACE-01 and QA-PLACE-03 passed; QA-PLACE-02 failed on a wrong expectation in the test (a caregiver who is not assigned to a handover is rightly answered 404), corrected here; the other failures are the six known stale cases. Full regression of this candidate (run 53291925669, 2 Jan): QA-PLACE-01, QA-PLACE-02 (its first complete pass, with the 30-day and preferred-hospital parts) and QA-PLACE-03 passed; inventories at 104 operations and 63 protected writes; it ends FAIL on the six known stale cases only. Chromium here, with the server's real routes and security headers and a stand-in for Google: search, choice, drag, tap, pasted links, device position, refusals, phone and desktop, light and dark. Not checked: Google's real map and real short links, a real phone | Owner: deploy, then try it on staging on a phone. Next: part 2b, the preferred hospital and the Emergency view's directions; then step 32, saved places on the screen |
| G6 | Place picker, step 31 part 2b (owner go-ahead 2 Jan 2027; screen only, REST unchanged, no package added): the picker on the preferred hospital in the care circle profile (`src/Groups.tsx`), the Emergency view's directions to the hospital's pin and its address (`src/EmergencyView.tsx`), the hospital's place on the offline emergency card without Google's pin (`src/emergency-card-rules.mts`), and a named link replacing a suggestion's words | — | Merged (pull request #50) | `tests/emergency-card-rules.test.mjs` (1 new), `tests/place-picker-rules.test.mjs` (1 new, 1 changed), one browser test each in `tooling/e2e/recipient-profile.spec.mjs` and `emergency.spec.mjs`. Chromium here with a stand-in for Google: the profile form and the Emergency view, phone, light and dark. Not checked: a real phone's maps app opening the pin | Next: step 32, saved places on the screen |
| G7 | Place picker, step 32 (owner go-ahead 2 Jan 2027; screen only, REST unchanged, no package added): saved places in the picker (listed first, narrowed by typing, the tick "Save this place for the circle"), and the Saved places card on Overview to add, change and remove (`src/SavedPlaces.tsx`, `src/saved-places.ts`, additions to `PlacePicker.tsx` and `place-picker-rules.mts`) | — | In progress: candidate on `qa/preflight-saved-places-screen` | `tests/place-picker-rules.test.mjs` (4 new), one new browser test in `tooling/e2e/handovers.spec.mjs` and additions to `recipient-profile.spec.mjs`. Chromium here with a stand-in for Google and for the list: the picker's list and tick, a failed save and its retry with the same key, the hospital's tick, and the card (add, change, remove), phone. Not checked: the real saved-places requests from the screen on the hosted site | Owner: deploy, then add a place on staging. Next: the owner's phone checks (a shared short link, "Use where I am now", the maps app at a pin) |
| — | Out of pilot scope: Redis (A01 beyond the existing foundation), BullMQ (A02), Socket.IO (A03), SMS (A06), device push (A07), production deployment (A09) | A01–A03, A07, A09 | Deferred by pilot decision | — | Revisit before any non-pilot release |

### Completed pilot increments

| Increment | Roadmap ID | Status | Commit | CI evidence |
| --- | --- | --- | --- | --- |
| Branch consolidation and hosted synthetic pilot mode | A09 (pilot only) | Verified (scope), promoted 16 Dec | `a02997a`, `25a897c`, `8c23b99` | 49749414136, 49749419505, 49760273184, 49769187009 |
| Pilot email verification and password reset (Resend/Brevo), invite allowlist | A06 | Verified (scope), promoted 16 Dec | `f39a8b7` | 49784131082, 49784136240 |
| Resend code after 60 s; no relationship for caregivers | A06 | Verified (scope), promoted 16 Dec | `80994c1` | 49796781633, 49796785963 |
| Pilot vault on the owner's S3 bucket without antivirus (`VAULT_SCANNER=none`) | A05 | Verified (scope), promoted 16 Dec | `807601b` | 49806212480, 49806218164 |
| Handover checklist local draft and single Save | APP-05 | Verified (scope), promoted 16 Dec | `e1d4928` | 49808851844, 49808858639 |
| Completion evidence only from vault uploads (fixes 400 on typed IDs) | APP-05 | Verified (scope), promoted 16 Dec | `8a2ed3c` | 49811086665, 49811091354 |
| Handover sort/filters, prerequisite document picker, save bar styling | APP-05 | Verified (scope), promoted 16 Dec | `5d17c2e`, `0f50335` | 49817530483, 49817538257 |
| Audit fields (createdAt/updatedAt/createdBy/updatedBy) and soft delete on all collections | APP-14 | Verified (scope), promoted 16 Dec | `8e39356`, `d9c340c` | full regression 49841181700 |
| Sort and filters on every list (REST 2.10.0) | APP-13 | Verified (scope), promoted 17 Dec | `e035aed`, `7cf3cab` | full regression 49872156910 |
| Email notification digests (phase 1 above, REST 2.11.0) | A07 email, A06 | Verified (scope), promoted 17 Dec | `c2e986e`, `439bbc6` | full regression 49878598997 |

### Open items across phases

| Item | Status | Owner action / next step |
| --- | --- | --- |
| QA-VIS-01 sign-in/registration screenshot baselines predated the email-verification copy; the only failing check in every full regression until 19 Dec. Refreshed (Phase 0.3) and confirmed by full regression 50468866651 | Closed 19 Dec | — |
| Soft-delete-only erasure (owner rule 19 Dec: soft delete is the only delete and behaves as a real delete everywhere; the e-mail of a deleted account can register again): a deleted account's records stay in the database flagged `isDeleted`/`deletedAt`; a data-protection review for production will need real erasure or a documented retention basis | Deferred to the production phase | Decide retention periods and an erasure job with the legal and privacy review |
| Render deploys are manual (`autoDeployTrigger: off`) | Owner action needed | Deploy the latest `production-foundation` commit after each promotion |
| `pilot-reconcile.yml` re-enabled 19 Dec 2026. The `pilot` environment now holds `MONGO_URI`, `EMAIL_API_KEY`, `CARE_CIRCLE_PILOT_EMAILS` (secrets) and `EMAIL_PROVIDER`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `EMAIL_DAILY_LIMIT`, `CARE_CIRCLE_PUBLIC_ORIGIN` (variables). Manual run 50461480117 on `fda8ddf` succeeded before the email settings existed: dose slots regenerated to 21 Dec, 5 unconfirmed doses marked MISSED, 15 missed-dose alerts created, 50 outbox events published, no errors, 2 min 23 s (backlog). Its log reads "No external notifications are sent", so the email pass has not yet run on the hosted pilot; no user has opted in | Deferred by owner (19 Dec) | Later: confirm a scheduled run appears, opt one invited account in, check the `Notification email:` count line |
| `real-qa` environment has no secrets, so real Atlas/AWS QA modules cannot run | Owner action needed (optional) | Add secrets only if provider acceptance is wanted |
| Temporary branches `qa/verify-*`, `data/audit-fields`, `feature/*`, `docs/phase-tracker` remain on GitHub (this tooling cannot delete branches) | Owner action needed (optional) | Delete them in GitHub when convenient |

## Historical checkpoint before container remediation and Redis promotion

| Item | Evidence / status |
| --- | --- |
| Verified integration baseline | [ddbbf49](https://github.com/rushikesh619/care-circle/commit/ddbbf49b10882863ad34b9164f0094abfdbc23bc), promoted to production-foundation |
| Baseline candidate preflight | [49135973994](https://github.com/rushikesh619/care-circle/actions/runs/49135973994) passed |
| Baseline quality | [49135974016](https://github.com/rushikesh619/care-circle/actions/runs/49135974016) passed |
| Baseline targeted Phase 2 | [49135974026](https://github.com/rushikesh619/care-circle/actions/runs/49135974026) passed |
| Baseline full QA | [49135974001](https://github.com/rushikesh619/care-circle/actions/runs/49135974001) passed |
| Blocked candidate | [f719f68](https://github.com/rushikesh619/care-circle/commit/f719f68ca1294cc08175f90c3d8b1be9da457ac9), qa/preflight-phase2 |
| Candidate preflight / quality / targeted | [49136843994](https://github.com/rushikesh619/care-circle/actions/runs/49136843994), [49136844002](https://github.com/rushikesh619/care-circle/actions/runs/49136844002), [49136843979](https://github.com/rushikesh619/care-circle/actions/runs/49136843979) passed |
| Candidate full QA | [49136843966](https://github.com/rushikesh619/care-circle/actions/runs/49136843966) failed: external image vulnerability gates; [evidence artifact](https://github.com/rushikesh619/care-circle/actions/runs/49136843966/artifacts/16686056277) |
| Immediate blocker | Harden or replace pinned Moto, ClamAV and Toxiproxy images; preserve actual service behavior and all high/critical security gates |

Do not promote the blocked candidate. Container remediation requires a new candidate and all
applicable green checks. The latest full QA failure is not a formatting failure.

## A. Application feature roadmap

| ID | Feature | Feature status | QA status | Remaining acceptance scope |
| --- | --- | --- | --- | --- |
| A01 | Redis | Partial; foundation verified | Partial | Distributed cache, authorization invalidation, rate limits, isolation and outage recovery |
| A02 | BullMQ | Pending | Pending | Durable jobs, reminders, escalation, retries, dedupe, failed jobs and worker recovery |
| A03 | Socket.IO | Pending; Mongo polling is staging transport | Pending | Authenticated minimal invalidations, group authorization, reconnect, multi-node delivery and revocation |
| A04 | IndexedDB offline synchronization | Partial; pilot Phase 4 (19 Dec): read-only offline view, durable encrypted dose queue with overlay, replay with review, expiry, account isolation, revocation purge and multi-tab refresh | Partial; unit and mocked browser cases, one real-server end-to-end run (4b) | Offline access after a page reload (snapshot not persisted, by design for now), offline actions other than doses, real-device and hosted pilot checks |
| A05 | PDF preview and file hardening | Partial; raster preview and vault exist | Partial; external image gate blocked | Authorized PDF preview, parser limits, malformed and malicious file rejection, real browser upload, real AWS acceptance |
| A06 | Email and SMS verification | Partial; pilot email verification/reset verified (scope) and promoted; operator codes retained; SMS out of pilot scope | Partial; unit and isolated integration cases, provider acceptance pending | Controlled provider delivery, contact-change re-verification, MFA recovery (pilot phase 3), bounce handling; SMS later |
| A07 | External push notifications | Partial; inbox exists; opt-in email digest channel verified (scope) and promoted 17 Dec 2026 (pilot phase 1); device push pending, out of pilot scope | Partial; QA-EXIST-12, QA-NOTIFY-01, unit and mocked cases; real provider and scheduled hosted run not yet observed | Device registration and push delivery, real provider acceptance, bounce/complaint handling |
| A08 | Privacy-request fulfillment | Partial; intake, own-request listing with filters; fulfilment by operator CLI, JSON export and soft-delete closure verified (scope) 19 Dec (pilot phase 2) | Partial | Authorized staff workflow, export, deletion, consent withdrawal, retention, audit and approved policy |
| A09 | Production deployment and acceptance | Pending | Pending | Infrastructure, monitoring, backup/restore, security and privacy approvals, UAT and release gates |

## B. QA strategy — five phases

| Phase | Scope | Status | Remaining work |
| --- | --- | --- | --- |
| 1 | Existing failure remediation and security | Initial scope verified | Maintain npm audits, Gitleaks, Semgrep, Trivy and passive ZAP; expand authenticated DAST and independent assessment |
| 2 | External service integration | Partial; hardened local baseline verified | MongoDB, S3 emulator, ClamAV and proxy regression; hardened images; Redis/BullMQ/Socket.IO and email/SMS/push integrations; actual provider acceptance separately |
| 3 | Functional and UI | Partial | Positive/negative/boundary API cases, full-stack browser vault, accessibility, visual regression, offline and responsive cases |
| 4 | Performance and resilience | Partial | Realistic load, stress, soak, concurrency, failure recovery, multi-node and disaster recovery |
| 5 | Production release gates | Pending | UAT, production infrastructure acceptance, penetration testing, compliance, deployment and release sign-off |

These phases describe the agreed working roadmap; they may overlap when a feature needs its
corresponding tests. They do not redefine the normative requirements.

## C. Testing category coverage

| Category | Current evidence / status |
| --- | --- |
| Unit, smoke, regression | Initial automated suites verified |
| ESLint, Prettier, TypeScript, syntax | Verified on baseline and blocked candidate |
| Static analysis, dependency audit, secret scanning, SAST | Initial gates verified |
| DAST | Partial; passive ZAP verified, authenticated coverage pending |
| Container vulnerability scanning | MongoDB, Moto, ClamAV, Toxiproxy and Redis QA images verified |
| Functional, positive, negative, boundary | Partial |
| API contracts | Partial; generated types and schema/reference checks exist |
| MongoDB integration | Initial real replica-set suite verified |
| S3 and ClamAV integration | Verified on previous local-service baseline; hardened candidate blocked |
| Redis, BullMQ, Socket.IO integration | Redis foundation verified; BullMQ and Socket.IO pending |
| Email, SMS, external push integration | Pending |
| Transactions, concurrency, idempotency | Partial; initial real database and HTTP cases verified |
| Full-stack E2E | Partial; real browser vault upload pending |
| Code coverage | Baseline floors: lines 47%, branches 85%, functions 60%; loaded modules only |
| Cross-browser | Initial mocked cross-browser suite verified |
| Responsive and accessibility | Partial |
| Visual regression | Pending |
| IndexedDB/offline synchronization | Partial |
| Performance/load | Initial bounded sample verified; production targets pending |
| Stress and endurance/soak | Pending |
| Failure injection | Partial; local MongoDB, storage, scanner and timeout cases verified on baseline |
| Disaster recovery | Pending |
| Penetration, UAT, production acceptance | Pending |

## D. Agreed execution order

| Order | Work item | Exit gate |
| --- | --- | --- |
| 1 | External container remediation | All four candidate workflows pass; no security waivers or functional regressions |
| 2 | Redis | Real local service integration, isolation and failure tests |
| 3 | BullMQ | Durable job and worker retry/recovery tests |
| 4 | Socket.IO | Authorized real-time and multi-node tests |
| 5 | IndexedDB offline synchronization | Real browser offline/reconnect and privacy regression |
| 6 | PDF preview and file hardening | Adversarial file tests and secure browser upload/preview |
| 7 | Email and SMS | Local delivery/OTP/recovery tests; controlled provider acceptance separately |
| 8 | External push | Delivery, privacy, dedupe and recovery tests |
| 9 | Privacy fulfillment | Approved policy, authorization, retention and audit evidence |
| 10 | Complete Phase 3 QA | Functional/UI/accessibility acceptance matrix |
| 11 | Complete Phase 4 QA | Load, stress, soak and recovery evidence |
| 12 | Complete Phase 5 QA | Production acceptance and explicit release approval |

For the hosted synthetic pilot, the phase tracker at the top of this document supersedes this
order: Redis, BullMQ, Socket.IO, SMS and push are deferred by pilot decision.

Redis, BullMQ and Socket.IO are a coordinated infrastructure increment. Prefer isolated local
services without new paid subscriptions for routine QA. Emulator or mock evidence does not
establish actual provider IAM, CORS, signing, encryption, delivery or availability behavior.
Provider usage charges may apply during controlled acceptance.

## E. Development and promotion rules

Follow [engineering standards](../CODING_STANDARDS.md) and [QA automation](../app/QA_AUTOMATION.md).
Run local preflight before commits/pushes when available; API edits bypass hooks and require
exact-SHA candidate CI. Preserve required checks, test assertions and security thresholds.
Use failed-job reruns only for transient failures on unchanged source. Source changes require a
new commit. Promote via non-force fast-forward only after all applicable checks pass. Do not
skip security scans for documentation changes without an approved dependency/branch policy.

For each increment record the feature ID, affected CC IDs, exact commit, tests, workflow links,
actual result, remaining limitations and next action. Keep production acceptance separate from
synthetic staging verification. Do not use actual patient data in QA.

## F. Current remediation increment — candidate

External image remediation (order 1): QA-only Dockerfiles for Moto, ClamAV and
Toxiproxy, exact built-image Trivy gates, matching targeted service recipes and
run-specific cleanup. Based on artifact 16686056277: 15 Moto, seven ClamAV and
two Toxiproxy HIGH package findings. Existing upload, scanner, rollback and
network fault assertions are retained. Related CC IDs: CC-051, CC-054, CC-071,
CC-072 and CC-078. Candidate verification pending; order 1 remains blocked
until all four checks pass. Redis remains the next feature increment.

Remediation follow-up: run 49139665603 confirmed zero HIGH/CRITICAL findings
in rebuilt ClamAV and Toxiproxy, but Moto's exact package-version assertion
failed and Trivy found root runtime users in two Dockerfiles (DS-0002).
The next candidate compares Moto metadata before and after patching the same
pinned base, uses non-root runtime users and ClamAV's upstream unprivileged
entrypoint, and corrects the Prettier layout. Functional and full security
verification remain mandatory; no findings or assertions are waived.

Remediation follow-up (run 49141043041, artifact 16687494183): all three
patched images built; ClamAV, Toxiproxy and filesystem configuration scans
passed. Moto still reported five HIGH findings against older msgpack,
setuptools and urllib3 versions, despite patched installed distributions.
Moto's package version remained 5.2.5.dev0. The pip vendored package inventory
is a suspected additional source (Trivy discussion #11031). The repair candidate
records pip's vendor inventory, uninstalls the unnecessary pip distribution,
asserts that pip is no longer importable and smoke-imports Moto and the runtime
libraries. No scanner exclusions are introduced. Existing functional service
and HTTP tests passed in targeted run 49141043034 (6 and 5 cases), but the
workflow failed formatting and the full service suite was blocked by the
image gate. A separate verification branch checks exact candidate formatting,
preflight and full QA before promotion to the main candidate branch.

Redis foundation increment (candidate, verification pending): container remediation
verified on 6d788ac by runs 49144112009, 49144112091, 49144112123 and 49144112045;
that exact commit was promoted to production-foundation. A01 is partial:
opt-in loopback Redis with node-redis, opaque run-scoped keys and atomic shared
30/minute authentication IP limits. Existing MongoDB identifier counters,
transactional session and membership checks remain authoritative. Redis-enabled
rate limiting fails closed on unavailable Redis; no silent local fallback.
Health reporting and actual disposable Redis integration plus image scanning are
added. Redis persistence, distributed authorization cache/invalidation, real
multi-process HTTP regression and production TLS/ACL remain pending. BullMQ and
Socket.IO remain pending. Related acceptance cases CC-054, CC-065, CC-077, CC-078.
The isolated review workflow generates the npm lock and exact formatting, then
runs preflight and full QA; generated source must be imported and validated
before candidate promotion. Redis is disabled unless explicitly enabled.

Redis review follow-up: run 49145196052 failed on a repository-relative file
path; run 49145771712 passed dependency installation, formatting, lint and
strict types but failed invalid-port validation (URL constructor threw before
the controlled configuration error). The generated lockfile and formatter
output from artifact 16689134590 are incorporated with matching Git blob
identities; numeric port validation and boundary tests are corrected. The
review now checks out the triggering SHA, installs the committed lockfile and
checks formatting without rewriting source. Full Redis QA remains pending.

## G. QA-first consolidated candidate — 14 December 2026

The verified Redis foundation 577680b was promoted to production-foundation after all five
workflows passed (49146195381, 49147818483, 49147818415, 49147818401, 49147818482).
The earlier isolated repair workflow commit 8db3eb8 is intentionally excluded. The original
execution order in section D is superseded for current work by this QA-first sequence; feature
requirements and the five QA phases are unchanged. No new application feature is promoted until
the agreed existing-functionality QA baseline is verified.

| Increment | Candidate scope | Status |
| --- | --- | --- |
| QA-F01 | Traceability inventory of REST operations and audit findings | Candidate; case-by-case mapping incomplete |
| QA-F02 | Protected GET authentication, response schemas, role/assignment checks, pagination, malformed input | Candidate |
| QA-F03 | Dose transaction failure at four write collections and exactly-once retry | Candidate |
| QA-F04 | Live caregiver screen journeys, keyboard checks and axe accessibility | Candidate |
| QA-F05 | Visual evidence for workspace and signed-out screenshot comparison | Candidate; reviewed baselines pending |
| QA-F06 | k6 authenticated snapshot smoke, load, stress, spike and segmented soak | Candidate; extended profiles not run |
| QA-F07 | Scoped BSON backup/restore, concurrent Mongo outage and latency regression | Candidate; full DR and replica failover pending |
| QA-F08 | Complete positive/negative/boundary and user journey mapping, multi-role and multi-node coverage | Pending |
| QA-F09 | Complete acceptance evidence and resume feature work | On hold |

All changes are grouped in one candidate before CI triage. Review generated visual baselines
before committing them; never accept screenshots automatically. The synthetic QA results do not
establish production SLOs, WCAG conformance, full disaster recovery or provider acceptance.

## H. Consolidated QA first-run evidence and correction

Run 49149732914 on f1dbf19 passed 91 unit tests, 48 expanded API tests,
five transaction/recovery tests, three Mongo fault tests, 32 mocked browser tests and
all existing security/service gates. k6 smoke completed 150 authenticated iterations
plus one health check, 300/300 checks, zero HTTP errors and p95 22.418056 ms.
Four of eight live browser tests passed. Desktop/mobile signed-out accessibility failed
on aria-prohibited-attr at the toast stack; visual checks failed because references were absent.
The correction gives the named toast container a group role, preserves child alert/status
semantics, and imports four visually reviewed, SHA-256-checked viewport screenshots from
artifact 16691542506. These are initial sign-in/registration references, not full-page or
workspace visual acceptance. Snapshot updates are disabled in normal live QA. The exact
formatter and preflight must pass before the correction is submitted for full verification.
No accessibility rule, assertion, security gate or performance threshold is waived.

## I. Consolidated QA expansion candidate

The prepared correction f5264ce passed preparation run 49151672007 and was synchronized to the
QA candidate. This increment adds request-body schema rejection and boundary checks, real handover
lifecycle, group edit role matrix, checklist rollback at three write stages, cross-module concurrent
writes, Mongo bandwidth/intermittent outage testing, S3 object backup/restore, live medication and
privacy intake journeys, and mixed read/write k6 with independent synthetic users and staggered
refresh rotation for a continuous two-hour soak. Resource sampling and post-load persistence checks
are included. An independent disposable three-node Mongo replica election test checks majority
committed data before/after loss of a primary and recovery of the paused node. This tests database
behavior only; the application's current single-node direct-connection QA topology is unchanged.
All new scenarios await candidate CI. Visual comparisons remain limited to reviewed signed-out
screenshots; complete role-by-operation and CC acceptance mapping, remaining functional journeys,
packet-loss/multi-service faults, API-level failover and full infrastructure recovery remain open.
No production acceptance or new feature development is claimed.

## J. Expansion execution and corrective increment

Candidate ab2597e passed preflight 49153706245, quality 49153706261 and targeted 49153706311.
Full QA 49153706227 failed four cases (290/294 tests passed). Contract boundaries 65/65,
replica election, S3 round-trip, checklist rollback, concurrent writes, privacy intake and mixed
k6 smoke passed. Correct task optional-outcome DTO serialization, enforce explicit browser
confirmation with persisted dose status, and measure repeated Mongo recovery using a bounded
30-second synthetic budget with fail-closed intermediate assertions. See
[document 08](08_Implementation_Coverage_Audit.md) for evidence and remaining scope. No
promotion or extended profile execution until the correction passes exact candidate CI.

## K. Corrective QA checkpoint verified — 14 December 2026 IST

Exact e3e9269 passed preflight 49155499955, quality 49155499992, targeted 49155500066 and full QA
49155499985 (artifact 16693499902). All 295 reported tests and 71 full QA stages passed. Four
previous failed cases now pass; the new legacy-null regression also passes. Mixed k6 smoke:
181 requests, 360/360 checks, zero errors, p95 29.662317 ms. Three-node election/majority write
18.498 s; Mongo reconnect 10.018 s and 0.017 s. See [living audit](08_Implementation_Coverage_Audit.md).
This is a verified scoped synthetic checkpoint, not full requirements or production acceptance.
Next: consolidate remaining coverage and execute extended load/stress/spike/soak; preserve
production-foundation at 577680b until agreed QA acceptance and promotion (historical checkpoint; see latest synchronization below). No feature work yet.

## L. Auth and dependency coverage increment — verified

Extend authentication rejection to 46 mounted bearer-protected write operations, separate fail-closed checks for two unimplemented device operations, plus refresh
cookie cases, explicit read role matrix for 17 operations, revocation and simultaneous storage/
scanner failure recovery. Preserve existing assertions and verified checkpoint. The new suites
passed exact-SHA preflight and full execution on bb2c994. Complete operation/role/CC acceptance remains open.

The contract boundary suite also adds explicit FIXED_TIMES, INTERVAL_HOURS and PRN variants,
conditional invitation identity, declined-assignment reason and skipped-dose reason cases. These
are request-schema tests rather than complete business acceptance. The two device operations
remain pending feature implementation; unavailability checks do not establish authentication coverage.

## M. Latest verified checkpoint — 14 December 2026 IST

bb2c994 passed preflight 49216277161, quality 49216277238, targeted 49216277100 and full QA
49216277132 (artifact 16718788048). 369/369 reported tests, 72/72 stages passed. 67 auth/role
cases, 71 schema cases, six vault fault cases. Mixed k6 smoke: 181 requests, 360 checks,
zero errors, p95 26.981482 ms. 20/78 findings have scoped case mappings, 58 unmapped.
Remaining: complete write role and business journeys, CC acceptance evidence, workspace visual/
accessibility and offline recovery, broader DR and extended performance profiles. Device
registration/deletion remain unimplemented; verified unavailability is not feature acceptance.
Production remains at 577680b; no production promotion or release acceptance.

## N. Consolidated business-write and rollback candidate

From verified bb2c994, add six lifecycle/role cases and nine collection-fault cases covering
handover decline/reassign/cancel and completion, invite approval/concurrent bound redemption,
last-admin/removal/unassignment, medication PRN/revision/stop and claim/correction,
privacy intake ownership/idempotency. Expand scoped CC mapping to 32/78. All 15 new tests passed on aaf4100 in full QA 49219303410; remaining write matrix, visual,
offline, DR and extended load remain open. No production release or new feature acceptance.

## O. Business-write execution and browser login isolation correction

Candidate aaf4100 passed three workflows; full QA 49219303410 (artifact 16721215069)
reported 383/384 tests and 71/72 stages. All 22 business cases passed; one mobile workspace
login failed with RATE LIMITED visible in the captured screenshot. Preserve the real 30/60s
IP limit: isolate auth-heavy suites using logged 61-second expiry stages; assert real login HTTP
status before UI checks. Full QA must pass on the correction before promotion or new scope.
See document 08. Last all-green checkpoint remains bb2c994. No production change.

## P. Corrective business-write checkpoint verified — 14 December 2026 IST

7a7cec7 passed 49221441207 (preflight), 49221441586 (quality), 49221441298 (targeted),
49221441188 (full QA), artifact 16720873872. 384/384 reported tests, 74/74 stages; both auth
windows and 12/12 live browser tests passed, including QA-UI-02 mobile. 22/22 business tests.
Mixed k6 smoke 181 requests, 360 checks, zero errors, p95 35.883228 ms. 32/78 scoped CC mappings;
46 unmapped. See document 08. Remaining full write matrix, CC acceptance, workspace visuals,
accessibility/offline, application-level recovery and extended performance remain open.
No production promotion; production-foundation remains 577680b.

## Q. Identity, privacy and reconnect increment — candidate

From verified 7a7cec7, add seven real API tests and extend the two live workflow cases with
lost-response replay, offline lock and authorized reconnect. Include identity verification/reset,
refresh rotation, MFA/consent, cross-circle roles, contact attestation, invite expiry and
private document timeline/cross-group upload isolation. Expand scoped CC mappings to 50/78.
No new provider subscriptions or real data. All new checks passed exact-SHA full QA in isolated preparation run 49225208253.
Remaining visual references, broader accessibility, offline persistence, distributed recovery,
extended profiles and final acceptance remain open.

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

## Real infrastructure QA increment — candidate, not accepted

| Workstream | Candidate status |
| --- | --- |
| Infrastructure configuration and protected workflow | Implemented; cloud verification pending |
| Real Atlas and AWS S3 orchestration | Implemented; live validation pending |
| Retained run fixtures and normal-stage manual accounts | Implemented; acceptance pending |
| Existing API, vault, browser and recovery suites | Adapted; regression results pending |
| Real cloud network interruption | Implemented with isolated TLS routing; live verification pending |
| Atlas provider election | BLOCKED pending supported tier and approved control |
| Performance | DEFERRED; all five profiles and embedded load sample |
| Evidence and private manifests | Candidate; access and redaction verification pending |
| Preflight, repeatability and final promotion | Pending |

See app/QA_AUTOMATION.md for configuration, safety constraints and acceptance gaps.

## Parallel targeted QA acceptance

Baseline: 8c41dc4 passed the local regression, not cloud acceptance. Implementation candidate
adds targeted selection and a fail-fast quality gate ahead of independent matrix jobs. Cloud
jobs require the protected real-qa environment; matrix concurrency is bounded at three cloud
jobs and three non-cloud jobs. The dedicated DEV deployment remains on hold.

| Module | Acceptance evidence | Status |
| --- | --- | --- |
| quality | Exact locked candidate preflight | Pending verification |
| atlas | TLS replica-set connectivity, retained write and rollback | Pending live verification |
| atlas-election | Actual authorized provider election | BLOCKED |
| api | Integration, expanded API and business journeys | Pending live verification |
| auth | Role matrix and identity lifecycle | Pending live verification |
| recovery | Transaction rollback, scoped restore and API process recovery | Pending live verification |
| vault | Real S3, ClamAV, invalid credential rejection, vault lifecycle, data evidence | Pending live verification |
| fixtures | Normal-stage manual accounts and actual upload/download | Pending live verification |
| browser | Actual desktop/mobile browser regression | Pending live verification |
| dast | Loopback candidate ZAP baseline | Pending live verification |
| faults | Actual Atlas/S3 TCP interruption, scanner faults and recovery | Pending live verification |
| redis | Isolated actual Redis and image scan | Pending verification |
| source-security | Gitleaks, Semgrep and Trivy source checks | Pending verification |
| mocked-browser | Existing frontend regression, not real cloud acceptance | Pending verification |
| performance | Smoke, load, stress, spike, soak and bounded sample | DEFERRED |
| final combined regression | Explicit real acceptance run after module verification | Pending |

No acceptance evidence is inferred from implementation. Only a successful run against the
exact reviewed commit closes its applicable gate. The final consolidated commit remains
unpromoted until required real acceptance passes.

## Persistent database slot optimization

The Atlas diagnostic on 5701566 connected and verified replica-set availability but received
provider error 8000 during index creation. The exact provider reason is unconfirmed. Replace
run-named databases with bounded persistent module slots and read-only manual index verification.
Create only missing indexes, refuse incompatible definitions, preserve previous data, and
scope cleanup/reconciliation and evidence to run-owned groups. Exclusive slot leases guard
overlapping executions. Atlas-only, repeat-run and module regression acceptance remain pending;
no existing databases are automatically deleted. See app/QA_AUTOMATION.md for the slot allowlist.

## Branch consolidation and hosted synthetic pilot — 16 December 2026 IST

Reconciles the roadmap with work that had been spread across QA branches, and records the first
hosted synthetic-data pilot. `production-foundation` is the single development branch;
promotion remains non-force fast-forward only after verified CI.

Consolidation (candidate a02997a, fast-forwarded from bcc4cd2): merged
`qa/existing-scope-qa-result`, `qa/cloud-provider-acceptance-result`,
`qa/offline-journal-qa-result` and `qa/verify-atlas`. Documentation conflicts were resolved by
keeping both sides. Superseded `prepare-*` drafts and `qa/verify-all` (older draft of
verify-atlas) were not merged. The full branch-to-SHA record is kept in the Care-circle
Project document `branch-consolidation-2026-12-16`.

Hosted pilot increment (25a897c, 8c23b99): adds opt-in hosted mode enabled only by
`CARE_CIRCLE_PUBLIC_ORIGIN` (https origin, public bind, trust proxy 1–3 hops, Secure refresh
cookie, single allowed origin, validated PORT), `render.yaml` for a free Render web service
without Redis, worker or vault, and startup stage logging with a 60-second stall warning.
Defaults keep loopback behaviour. The synthetic-data stage guard is unchanged. Redis, BullMQ,
Socket.IO and vault code are retained and disabled by configuration, not removed. Four new unit
cases (`tests/hosting.test.mjs`).

Verification evidence (GitHub Actions, public API):

| Commit  | Run                                         | Result                                                                                                  |
| ------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| a02997a | 49749414136 `qa/verify-mocked-browser`      | Success: preflight and mocked-browser suite                                                             |
| a02997a | 49749419505 `qa/verify-source-security`     | Success: preflight, Gitleaks, Semgrep, Trivy                                                            |
| a02997a | quality (push and pull_request)             | Success                                                                                                 |
| 25a897c | 49760273184 `qa/verify-source-security`     | Success: preflight (contracts, syntax, ESLint, Prettier, typecheck, coverage-gated tests, build), scans |
| 8c23b99 | 49769187009 `qa/verify-source-security`     | Success: same gates                                                                                     |

Manual observation, not automated evidence: the free Render web service built from
`production-foundation`, connected to a free Atlas M0 cluster, answered `/health/live`
(`stage: synthetic-atlas`), kept a logged-in session across a page refresh over HTTPS, and
logged the hosted listening line. The M0 index step completed on this occasion; the earlier
provider error 8000 cause remains unconfirmed.

Not run on these commits: real Atlas/AWS acceptance modules, full local-Docker QA, ZAP DAST,
fault injection and performance. No acceptance beyond the table is claimed. Production and real
patient data remain NO-GO. Known pilot limits: the free service sleeps after idle (first request
is slow), and nothing processes the reconciler or reminders while no worker runs.

## Pilot email verification (A06, email only) — verified scope, 16 December 2026 IST

Phase 2 of the hosted synthetic pilot. Owner decision: verification is email-only; SMS stays
out of scope. Health data remains synthetic; this increment admits real, explicitly invited
email addresses as account identifiers only.

- Identifier policy (`server/pilot-identifiers.mts`): `@example.test` is always accepted; a real
  address is accepted only when `CARE_CIRCLE_PILOT_EMAILS` lists it or its `@domain`. Unset
  keeps the previous closed behaviour. The error code is unchanged
  (`SYNTHETIC_IDENTIFIER_REQUIRED`). Invitation binding uses the same policy.
- Delivery (`server/email.mts`): Resend or Brevo transactional HTTPS APIs through built-in
  `fetch` (no new dependency; free hosts commonly block SMTP). 10-second timeout, no redirects,
  failures mapped to `PROVIDER_REJECTED`, `PROVIDER_UNAVAILABLE` or `PROVIDER_TIMEOUT` without
  key, recipient or code in logs. Refused for `NODE_ENV=test` and the `synthetic-qa` stage.
- Challenges (`server/challenges.mts`): one service issues purpose-bound eight-digit codes for
  the HTTP routes and the operator CLI; each new code consumes earlier open codes of the same
  purpose. Stored hashes are unchanged, so codes issued before this release stay valid.
- Routes: `register` (new or still-unverified account) and `password-reset/request` (verified
  account) send the code after the generic 202/204 response, so neither response nor timing
  reveals account state. Existing per-identifier limits apply (4 per 10 minutes).
- Pre-hijack defense (REST 2.5.0): re-registering an unverified address replaces its pending
  name and password and sends a fresh code; `POST /auth/verify` now also requires that
  password. Verifying therefore needs both mailbox access and the latest registration's
  password, so a first registrant cannot keep an address they do not control. The password is
  checked before the code is consumed. Verified accounts are never changed by registration.
  QA-ID-01 now asserts this (it previously asserted that duplicate registration never changed
  credentials).
- Free-quota guard: persistent per-UTC-day send budget (`EMAIL_DAILY_LIMIT`, default 80) in
  `auth_attempts`, with TTL cleanup.
- UI copy no longer says that no email is sent; the verify form asks for the password and
  keeps the one just entered at registration; labels are now "Email address", "Display name",
  "Verify your email", "Reset your password" and "Forgot password?". Browser specs updated.
- Configuration: `render.yaml` and `.env.example` list `CARE_CIRCLE_PILOT_EMAILS`,
  `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM`, `EMAIL_FROM_NAME` and `EMAIL_DAILY_LIMIT`.
  Without `EMAIL_PROVIDER` the operator CLI remains the only issuer.

Tests: one new mocked browser case (verify request carries the registered password), 20 new unit cases (`tests/email.test.mjs`, `tests/pilot-identifiers.test.mjs`) cover
configuration validation, allowlist parsing and enforcement, both provider request formats,
failure mapping and redaction, header-injection refusal, message escaping, budget exhaustion
and background failure logging. New isolated integration case QA-ID-04 covers code
replacement, eligibility and concurrent budget reservation against the MongoDB replica set.

Verification evidence for f39a8b7 (GitHub Actions, public API):

| Commit  | Run                                     | Result                                                                    |
| ------- | --------------------------------------- | ------------------------------------------------------------------------- |
| f39a8b7 | 49784131082 `qa/verify-source-security` | Success: preflight (incl. coverage-gated unit tests), Gitleaks, Semgrep, Trivy |
| f39a8b7 | 49784136240 `qa/verify-mocked-browser`  | Success: preflight and mocked cross-browser suite (incl. new verify case) |

Not run on this commit: QA-ID-01 and QA-ID-04 (isolated Docker or real Atlas QA), ZAP DAST and
provider delivery.

Not covered: real provider delivery, inbox placement, sender-domain setup (SPF/DKIM) and bounce
handling, which require the owner's provider account. Contact-change re-verification, MFA
recovery and SMS remain open. A06 stays Partial until a controlled provider acceptance is
recorded. Production and real patient data remain NO-GO.

## Resend code and caregiver relationship — verified scope, 16 December 2026 IST

Owner requests after the first pilot verification. REST 2.6.0.

- Resend code: new public `POST /auth/verify/resend` (generic 202, per-identifier limit 4 per
  10 minutes) and a "Resend code" button on the verify and reset-confirm screens. The button
  counts down 60 seconds after registration, a reset request or a resend. The server enforces
  the same 60-second cooldown per account and purpose in the shared challenge service (issue
  time derived from the fixed 10-minute TTL, so existing records need no migration); the
  operator CLI is exempt. Reset reuses `password-reset/request`.
- Caregiver relationship: caregivers are hired or professional helpers, so the relationship
  field is hidden for them in the invite form and member editor, never sent, discarded by the
  server if supplied (`relationFor`), stored as null and omitted from Member and Invite
  responses, including labels stored earlier (`relationShown`). Every other role still requires
  a relationship. Contract: `relationLabel` is optional in Member, Invite and the invite request.
- Tests: 2 new group-rule unit cases, 2 UI-rule unit cases, 2 mocked browser cases (countdown
  with a fake clock; caregiver roster, editor and invite body), reset-screen countdown
  assertion, and QA-ID-04 extended with cooldown and resend endpoint checks (not executed here).

Evidence for 80994c1: runs 49796781633 (`qa/verify-source-security`: preflight, Gitleaks, Semgrep,
Trivy) and 49796785963 (`qa/verify-mocked-browser`: preflight and mocked cross-browser suite
including both new cases) passed. QA-ID-04 was not executed.

Not changed: care recipient permissions and the privacy-request intake (A08, still intake
only). Production and real patient data remain NO-GO.

## Pilot vault without antivirus (A05) — verified scope, 16 December 2026 IST

Owner decision: enable the document vault on the free hosted pilot with the owner's private S3
bucket, without ClamAV (the 512 MB free instance cannot run it). REST 2.7.0.

- `VAULT_SCANNER` (`server/vault-scanner.mts`): `clamav` by default; `none` is accepted only
  with `CARE_CIRCLE_STAGE=synthetic-atlas` and never with `NODE_ENV=test`, so QA keeps scanning.
- Under `none`, uploads skip only the antivirus pass. Size, SHA-256 checksum, file-signature,
  private versioned bucket (`VAULT_BUCKET_UNSAFE` guard), SSE-S3, create-only promotion and
  download-only delivery are unchanged. Files are recorded as `NOT_SCANNED`, never `CLEAN`.
- Read, list, link and archive rules accept `NOT_SCANNED` only while the pilot policy is active;
  re-enabling ClamAV hides those files until they are uploaded again.
- `GET /groups/{groupId}/vault-status` adds optional `virusScanning`; the upload form shows a
  "not virus-scanned" notice when it is false. Startup logs the active policy.
- `render.yaml` lists `VAULT_ENABLED`, `AWS_REGION`, `VAULT_BUCKET`, `AWS_ACCESS_KEY_ID`,
  `AWS_SECRET_ACCESS_KEY` and `VAULT_SCANNER` as dashboard values; `VAULT_SETUP.md` section 5
  covers bucket CORS for the pilot origin and a dedicated IAM user.
- Tests: 4 scanner-policy unit cases (including document visibility) and 1 object-store case
  (NOT_SCANNED recorded; signature check still rejects a spoofed PDF).

Evidence for 807601b: runs 49806212480 (`qa/verify-source-security`: preflight, Gitleaks,
Semgrep, Trivy) and 49806218164 (`qa/verify-mocked-browser`) passed.

Not covered: real S3 upload from the hosted browser (owner's bucket and CORS), malware
detection (deliberately absent), PDF preview and parser hardening. A05 stays Partial; the
antivirus requirement in document 04 remains a release gate. Production and real patient data
remain NO-GO.

## Handover checklist draft and Save — verified scope, 16 December 2026 IST

Owner request: the Handovers tab was slow because every checklist tick wrote an encrypted retry
entry, sent a PATCH and reloaded the whole care snapshot while the screen was locked. REST 2.8.0.

- Ticks are now a local draft (`src/checklist-drafts.mts`), kept per user, circle and task in
  browser storage with a memory fallback, so they survive tab switches and reloads. Only task
  and item ids, booleans and the assignment version are stored; no labels or notes. Drafts are
  dropped when the assignment changes or the server already matches, and all drafts are cleared
  on explicit sign-out.
- "Save checklist" sends one `PATCH /tasks/{taskId}/checklist` with only the changed items;
  "Discard changes" drops the draft. Complete is disabled while changes are unsaved.
- Server (`server/checklist-rules.mts`): 1-100 unique items, all must exist (404), at least one
  must change (409 `NO_CHANGES`), only changed items are stamped, newly ticked items move the
  task to IN_PROGRESS. Same idempotency, If-Match, assignment-version, audit and outbox handling
  as the single-item route, which is kept for compatibility.
- The encrypted durable retry journal accepts the batch request with the same strict shape
  checks.
- Tests: 4 batch-rule, 5 draft-store and 1 journal unit cases; 1 mocked browser case (no request
  while ticking, draft kept across tab switch, exactly one save request with If-Match); QA-EXIST-11
  integration role/replay case and role-matrix fixture (not executed here).
- Evidence for e1d4928: runs 49808851844 (`qa/verify-source-security`: preflight, Gitleaks,
  Semgrep, Trivy) and 49808858639 (`qa/verify-mocked-browser`) passed. The first candidate
  68ea5a5 failed format:check only (`qa/run.mjs` reformatted by a newer local Prettier); the
  file was restored unchanged.

## Completion evidence input fix — verified scope, 16 December 2026 IST

Owner report: `POST /tasks/{taskId}/complete` returned 400 `INVALID_REQUEST` because the
completion form's free-text "Evidence document receipt IDs" box sent a value that is not a
24-character document id, which the contract rejects. The box is replaced by a list filled only
by vault uploads (or the existing outcome for corrections), with a Remove button per document.
No server or contract change. The mocked browser checklist case now also completes the task and
asserts the exact request body. Runs 49811086665 (source-security) and
49811091354 (mocked-browser) passed on 8a2ed3c.

## Handover list sort and filters, document picker, save bar — verified scope, 16 December 2026 IST

Owner requests. REST 2.9.0.

- `GET /groups/{groupId}/tasks` adds `sort` (`newest`, `scheduled-desc` default, `scheduled-asc`)
  and `type`. Named sorts map to fixed fields (`server/list-order.mts`), so clients cannot sort by
  arbitrary fields. The shared pager gains an ascending direction and creation order by `_id`;
  the default descending behaviour of every existing list is unchanged. The sort choice is bound
  into the signed cursor like other query parameters.
- Handovers tab: newest-first by default, with a toolbar for sort, status, assignment, type,
  assignee (not shown to caregivers, who only see their own) and overdue, plus Clear filters.
- Prerequisite documents: the multi-select box (which looked like an input and stayed empty with
  no vault documents) is replaced by a checkbox list of vault documents with an empty-state hint.
- Checklist save bar restyled as one highlighted row; changed items get a left accent.
- Tests: 3 unit cases (sort parsing and rejection, query building); mocked browser case asserts
  the default `sort=newest`, a filter reaching the request and Clear filters.
- Evidence for 5d17c2e: runs 49817530483 (source-security) and 49817538257 (mocked-browser)
  passed.

Other listings (members, invites, requests, notes, medications, dose logs, documents, timeline,
audit, notifications, privacy requests) are proposed as follow-up increments and not changed here.

## Audit fields and soft delete on all collections — promoted, 16 December 2026 IST

Owner decision: every collection carries `createdAt`, `updatedAt`, `createdBy`, `updatedBy` and
`isDeleted` (boolean, default false); every query excludes deleted records; Mongoose schema
timestamps own the dates; the actor comes from the access token; existing records without the
field count as not deleted; unique-key collisions are handled case by case.

- MongoDB has no database-level defaults, so `connect()` now returns an audited database
  (`server/data-store.mts`). Its `collection()` keeps the native driver API and types. Writes
  (insertOne, updateOne, updateMany, findOneAndUpdate) run through one Mongoose model per
  collection (timestamps, `strict: false`, `minimize: false`, no version key, Mixed `_id`).
  Aggregation-pipeline updates (vault cleanup claims), which Mongoose timestamps do not cover, use
  the native driver with a final stage stamping `updatedAt` (`$$NOW`) and `updatedBy`. Reads
  (findOne, find, countDocuments) use the native driver with the soft-delete filter, keeping the
  full cursor API. No query call site changed. Index management and unused driver methods pass
  through unaudited.
- `server/audit-fields.mts`: reads and updates add `isDeleted != true` unless the caller sets
  `isDeleted`; inserts set `_id`, `createdBy`, `updatedBy`, `isDeleted: false`; updates set
  `updatedBy` and, on upsert, `createdBy` and `isDeleted: false`; `createdAt`/`updatedAt` written
  by call sites are dropped so Mongoose timestamps own them (MongoDB rejects the same path in
  `$set` and `$setOnInsert`). Explicit domain values such as a task's `createdBy` are kept.
- Deletes are soft (`isDeleted: true`). TTL indexes still remove expiring records physically.
- `server/request-context.mts`: per-request actor via AsyncLocalStorage: the token's user after
  `auth()`, the signing-in account during login/verify, `ANONYMOUS` for other public requests and
  `SYSTEM` for the reconcile job and scripts.
- Unique-key case handled: MFA enrollment (`userId` unique) revives the user's soft-deleted
  enrollment instead of inserting a duplicate (`includingDeleted`). No other code path deletes
  and re-inserts a unique key today.
- Tests: 8 unit cases (filters, insert/update/upsert and pipeline stamping, conflict
  avoidance, refusal of replacement updates, per-request actor isolation). Integration evidence
  comes from the offline full regression (`full-qa.yml`, `infrastructure=local`): MongoDB
  replica-set suites, vault, faults, recovery, auth, live browser and DAST.
- Found by that regression and fixed: QA inventory counts for the two operations added earlier
  today (80 operations, 49 protected writes); snapshot members now omit the caregiver
  relationship like the team list (a stored `null` failed the Member contract); QA-ID-04 waits
  for a fresh per-IP auth window; the QA runner prints every failing TAP block. The
  `real-qa` environment currently has no secrets, so real Atlas/AWS modules cannot run.
- Evidence: offline full regression run 49841181700 on `8e39356` (`full-qa.yml`,
  `infrastructure=local`): lint, Prettier check and both typechecks clean; every unit and
  integration suite 0 failures (MongoDB replica set, vault, Toxiproxy faults, recovery, auth,
  business journeys); mocked browser 48 passed; live browser desktop and mobile 6 of 7; ZAP
  baseline 0 failures. The one failure is QA-VIS-01: the signed-out screenshots differ from the
  committed baselines because the sign-in and registration copy changed in the email
  verification increment already on `production-foundation`. Not caused by this change; the four
  PNGs need owner review and regeneration (see doc 08).

## Sort and filters on every list — promoted, 17 December 2026 IST

Owner request: filtering and sorting in every listing. REST 2.10.0.

- Server (`server/list-order.mts`): shared `dateOrders`, `enumParam`, `textSearch` (escaped
  regex), `queryFingerprint` (signed into hand-built cursors) and `inviteStatusFilter`. Applied to
  the ten paginated lists listed in document 03. Fixed on the way: the audit log ignored its
  documented `from`/`to`.
- UI: one `ListControls` toolbar (`src/ListControls.tsx`, `src/list-query.mts`) with Sort by,
  select, debounced search and date-range fields, and Clear filters back to each list's own
  defaults. Used on doses (status, regimen, time order; default earliest first as before),
  regimens (name search, active/stopped/all; default active), timeline and audit trail (type,
  from/to days converted at the circle's time zone), notifications (state), team roster (name
  search, role, A–Z/Z–A, in the browser), invitations and join requests (status), privacy requests
  (type, status) and task notes. The vault gains Sort by next to its existing filters. Default
  requests are byte-for-byte unchanged.
- Tests: 15 unit cases (`tests/list-filters.test.mjs`, `tests/list-query.test.mjs`, privacy cursor
  binding), integration case QA-API-04 (search, order, enum validation, cursor binding across ten
  lists) and the mocked inbox case now drives the toolbar.
- Evidence: offline full regression run 49872156910 on `e035aed`: lint, Prettier, typechecks,
  171 unit cases, coverage, build, mocked browser 48 passed, every MongoDB integration suite
  0 failures (including QA-API-04), ZAP 0 failures, live browser 6 of 7 on desktop and mobile.
  The only failure is the known QA-VIS-01 baseline review. An earlier run found the toolbar
  widening the two-column Medications page on desktop (QA-UI-02 overflow); fixed by letting
  columns and toolbar fields shrink (`.columns > *`, `.list-toolbar` selects and inputs).

## Email notifications (A07 pilot scope) — promoted, 17 December 2026 IST

Owner-approved phase 1 of the remaining roadmap: email delivery for in-app notifications on the
free pilot. Push (A07 device delivery), BullMQ and Socket.IO stay out of pilot scope.

- `server/notification-visibility.mts`: the inbox visibility rules, extracted unchanged and now
  shared by the inbox read model and email delivery.
- `server/notification-email.mts`: preferences, reachability (verified, invited, not
  `@example.test`), budget cap (three quarters of `EMAIL_DAILY_LIMIT`, conditional increment of
  the shared counter), privacy-safe digest, and the delivery pass with atomic claims, expiry
  (3 hours), stale-claim UNKNOWN (15 minutes), bounded retries (3) and per-pass limits.
- `server/reconcile.mts` runs the delivery pass after reconciliation when a provider is set and
  logs counts only. `.github/workflows/pilot-reconcile.yml` passes email settings from the
  `pilot` environment and generates a throwaway JWT_SECRET per run (nothing is signed).
- `server/account.mts`: `GET`/`PUT /account/notification-preferences` (REST 2.11.0);
  `src/NotificationSettings.tsx` on Account security.
- Fixed: an empty `EMAIL_FROM_NAME` (as CI passes unset variables) now means the default name.
- Tests: 6 unit cases (`tests/notification-email.test.mjs`) and one email config case;
  QA-EXIST-12 (preferences API) and QA-NOTIFY-01 (opt-in, visibility, membership removal,
  expiry, exactly-once, retry limit, budget cap) against MongoDB; one mocked browser case.
- Observation: the scheduled `pilot-reconcile` workflow had no runs since it was added; schedules
  need the `pilot` environment secrets and may take time to start. A manual run verifies setup.
- Evidence: targeted QA on `c2e986e` (contract drift, lint, Prettier, both typechecks, 177 unit
  cases, coverage gate, build; mocked browser) and offline full regression run 49878598997: every
  MongoDB suite 0 failures including QA-EXIST-12 and QA-NOTIFY-01, mocked browser 52 passed,
  ZAP 0 failures, live browser 6 of 7 per viewport. Only the known QA-VIS-01 baseline review
  fails.


## Phase 0.1 error boundary and unmatched routes — 19 December 2026 IST

First Phase 0 step (owner go-ahead 19 December). Before this change the final error handler in
`server/index.mts` turned every non-`Fault` exception into `503 DEPENDENCY_UNAVAILABLE` without
logging anything, and the `/api/v2` catch-all answered unmatched paths with the same 503, so a
typo or the unimplemented `/devices` operation read as an outage on the hosted pilot
(confirmed live: `POST /api/v2/devices` → 503 before the change).

- `server/http-errors.mts` (new): `apiNotFound` (404 `RESOURCE_NOT_FOUND`), `notImplemented`
  (501 `NOT_IMPLEMENTED`), `resolveError` (same status/code mapping as before, including the
  body-parser 400/413 cases), `describeError` (error class, numeric or `[A-Z0-9_]` code, up to
  eight stack frames; the message is never included because driver messages can quote document
  values) and `errorHandler(log)` which logs for 5xx other than 501 as
  `Request <id> <METHOD> <path without query> failed with <status> <code>: <description>`.
- `server/index.mts`: `/devices` and `/devices/{deviceId}` mounted as 501; catch-all replaced by
  `apiNotFound`; inline handler replaced by `errorHandler()`. No route, DTO or contract change;
  the error envelope is unchanged.
- Document 03 error catalog: 404 now also covers unmatched paths; 501 row added.
- Verification (local, targeted): `tests/http-errors.test.mjs` 7 cases and
  `tests/routes-migration.test.mjs` pass; server typecheck, ESLint and Prettier clean on the
  changed files; the real server started against Atlas on loopback: `/health/live` 200,
  `/api/v2/no-such-route` 404, `POST /api/v2/devices` 501, `DELETE /api/v2/devices/abc` 501,
  `/api/v2/groups` without token 401, non-API path 404 text. Quality workflow run id to be
  recorded after push.
- Not changed: Render deployment (manual), QA suites (none asserted 503 for unmatched paths),
  OpenAPI document (the device operations keep their declared responses; 501 is documented in
  document 03 only).

## Phase 0.2 key ring and secret rotation — 19 December 2026 IST

Before this change `JWT_SECRET` was used raw for access-token signing, rate-limit and
challenge hashes, cursor signatures and the Redis throttle, and as the master for the MFA and
invite encryption keys, with no key identifier anywhere. A leak would have required rotating
one value that also decrypts every authenticator secret and stored invite code, with no way to
tell which secret had produced a stored value. Phase 3 (recovery codes) would have added more
data under the same secret, so this came first.

- `server/keys.mts` (new): `loadKeyring()` derives one 32-byte key per purpose with HKDF-SHA256
  from `JWT_SECRET`, and from `JWT_SECRET_PREVIOUS` while a rotation completes (validated:
  32 bytes or more, different from the current secret). Each key set has a 12-hex key id. Helpers:
  `signAccessToken` (kid header), `accessTokenKey` (jose key resolver by kid), `macSign` /
  `macValid` (current key signs, current and previous verify), `ciphertextKeyId`, `needsReseal`.
- `server/identity.mts` `seal`/`unseal` and `server/invite-crypto.mts` `protectInvite` /
  `recoverInvite`: ciphertexts are `keyId.iv.tag.data`; three-part legacy values decrypt through
  the raw secrets. `bindIdentifier` / `boundIdentifierMatches`: single-use invites store
  `bindingKeyId`; legacy hashes (no key id) are checked against the raw secrets until the invite
  expires (72 hours), because the hashed e-mail is not stored.
- Callers moved to purpose keys: `auth.mts` (attempts, challenges, MFA, tokens), `index.mts`
  (verification by kid, challenge issue, Redis throttle), `care-service.mts`, `notifications.mts`,
  `privacy.mts`, `groups.mts` (cursors; invite binding and rate limit), `seed.mts`,
  `issue-verification.mts`; QA fixtures and the k6 runner mint tokens through `signAccessToken`;
  QA identity suites compute challenge hashes with the challenge key.
- `server/reseal.mts` (`npm run reseal`, `--dry-run`): re-encrypts users' MFA secrets, pending
  enrollments and invite codes not under the current key; conditional updates; counts only.
- Behaviour after deploy: access tokens issued by the previous build have no kid and are
  rejected with 401 `INVALID_TOKEN`; the client's existing refresh path issues a new token
  (refresh tokens are unkeyed SHA-256 hashes and unaffected). Cursors signed by the previous
  build are `INVALID_CURSOR` once; lists restart. Challenge hashes change key: a verification or
  reset code issued minutes before the deploy must be re-requested.
- Verification (local, targeted): 192 unit cases pass (6 new in `tests/keys.test.mjs`; rotation
  and legacy cases added to `invite-crypto`, `identity`, `privacy`); server typecheck, ESLint,
  Prettier; `npm run reseal -- --dry-run` against the pilot database reports 1 legacy MFA secret
  to move and nothing else; a read-only probe decrypts that real legacy ciphertext (20 bytes)
  under the new ring; the local server returns `SESSION_REVOKED` for a kid-signed token of an
  unknown user (signature accepted) and `INVALID_TOKEN` for a raw-signed token.
- Owner step after the Render deploy: `npm run reseal` once from a machine with the pilot
  `.env` (do not run it before the deploy; the previous build cannot read four-part values).
  Rotation procedure: app/README.md "Secret rotation".

## Phase 2 privacy request fulfilment — 19 December 2026 IST

Before this change privacy requests were intake only: any signed-in user could file ACCESS,
EXPORT, RECTIFY, DELETE or WITHDRAW requests, but nothing could act on them. Owner decisions
(19 Dec, in answer to three design questions): erasure is a soft delete only; the only reviewer in
the pilot is an operator on the command line; access and export requests end in a JSON download
inside the app. Full regression 50468866651 (dispatched after Phase 0) was reviewed first: the
QA-VIS-01 baselines passed, and its single failure was QA-AUTH-PENDING still asserting the
pre-Phase-0.1 `503` for `/devices`; that assertion now expects `501 NOT_IMPLEMENTED`.

- Contract (REST 2.12.0, `contracts/openapi.json`, generated client types): `PrivacyRequest`
  gains optional `resolvedAt`, `note` (reviewer note shown to the requester) and
  `exportAvailableUntil`; new `GET /privacy-requests/{requestId}/export` returning
  `PrivacyExport` (account, circles, records keyed by collection, truncation list); 409
  `INVALID_TRANSITION` before resolution or for other types, 410 `EXPORT_EXPIRED` after the
  72-hour window.
- `server/privacy-fulfilment.mts` (new): pure rules (`nextStatus`, `exportState`,
  `resolutionKind`, `leavingBlocked`, `exportRecord`, `ownedRecordFilters`) and the
  transactional operations `reviewRequest`, `rejectRequest`, `resolveRequest` (by type:
  export window; name correction; account soft delete; circle consent withdrawal) and
  `buildExport`. Account soft delete: `disabledAt`/`deletedAt`, session epoch bump, every
  session and refresh token revoked, MFA enrolments and the sealed authenticator secret removed,
  e-mail preferences cleared, pending invitations revoked, each membership ended the way
  REMOVE_MEMBER does (open tasks released with TASK_UNASSIGNED notices to admins and creators,
  membership version, MEMBER_REMOVED and GROUP_SCOPE_CHANGED audit + outbox, timeline entry);
  a circle left with no members is archived (the reconcile job skips it). Refused with
  `LAST_ADMIN_REQUIRED` and no writes while the account is the only admin of a circle that
  still has members. Consent withdrawal sets `withdrawnAt` on the circle's consent record, so
  `scope()` answers 403 `CONSENT_REQUIRED` to every member and the client clears that circle.
  All operator writes are audited as actor SYSTEM with the privacy request id in metadata.
- `server/privacy-admin.mts` (`npm run privacy-admin -- list | show | review | reject |
  resolve`, with `--note`, `--name`, `--dry-run`): prints ids, names and masked e-mail
  addresses only; a dry run performs every step inside the transaction and aborts it.
- `server/privacy.mts`: export route (requester only, state checks, audit row
  `PRIVACY_EXPORT_DOWNLOADED`, `Content-Disposition` attachment). The export projects stored
  domain fields, converts ids and dates, and drops any key matching hash, secret, encrypted,
  token or fence; credential collections are never read.
- `src/Privacy.tsx`: explanatory copy, reviewer note per request, "Download my data" button
  while the window is open (Blob download of the validated JSON), closed-window note.
- Verification (local, targeted): 205 unit cases (13 new: `tests/privacy-fulfilment.test.mjs`
  rules, CLI parsing, DTO and export schema; `tests/privacy-fulfilment-db.test.mjs` drives the
  operations against an in-memory stand-in for the audited database), coverage 57.6 / 89.5 /
  62.5 (gate 52 / 87 / 60), contract check, both typechecks, ESLint, Prettier. End to end on a
  disposable MongoDB 8 replica set in Docker with the real server and CLI, QA fixture of admin,
  caregiver and family: export refused before resolution (409) and for another account (404);
  CLI list, show (masked e-mail), review, dry run (no write), resolve; download 200 with 17
  collections, the caregiver's task, no other member's address, audited; sole-admin deletion
  refused with `LAST_ADMIN_REQUIRED` and no change; reject with note; caregiver deletion →
  `SESSION_REVOKED`, roster without them, task `UNASSIGNED`, admin `TASK_UNASSIGNED`
  notification, SYSTEM audit row and timeline entry readable, login 401; rectify name; circle
  withdrawal → snapshot 403 `CONSENT_REQUIRED` for both remaining members; re-resolution
  refused. No pilot-database write was made.
- CI: quality runs 50474044998 and 50474041297 on `6eb826c` passed.
- Not changed: `groups.mts` REMOVE_MEMBER (the system-actor equivalent lives in the new module;
  a shared helper is a refactor for when route tests exist); no notification or e-mail tells the
  requester that a request was resolved (the request list shows it); soft delete keeps records
  (open item above).

## Soft delete as the only delete — 19 December 2026 IST

Owner rule after Phase 2: every collection keeps soft delete, a soft-deleted document must behave
as a deleted one across the whole application, and it must never block functionality; in
particular a deleted account's e-mail address must be free to register again. The first Phase 2
build disabled the account but left the row live, so the unique e-mail index still refused the
address.

- `server/db.mts`: every unique index now carries `isDeleted: false` in its partial filter
  (`softDeleteAware`), so deleted documents are outside uniqueness: users' e-mail, refresh
  tokens, MFA enrolments, memberships, care-recipient slot, invites, redemptions, privacy request
  keys, notification dedupe keys, alert receipts, outcome and medication revisions, dose slots,
  idempotency records, document upload ids, staging keys, outbox event ids, sync signals.
  `ensureDatabaseIndexes` with `createMissing` also stamps `isDeleted: false` on documents that
  predate the audit fields (so the partial indexes cover them) and replaces a unique index still
  in its previous definition; any other difference still throws, and read-only verification
  (`qa/atlas-probe.mjs`) never writes.
- `server/audit-fields.mts`: `softDeleteUpdate` also sets `deletedAt`.
- `server/privacy-fulfilment.mts`: account deletion ends with the audited `deleteOne` on the
  user row (after the epoch bump, secret removal and revocations), so reads skip the account and
  registration with the same address inserts a new user. `privacy-admin show` reads the
  requester including deleted rows and marks it "(deleted)".
- Deploy note: the first start of this build on the pilot database drops and recreates the
  unique indexes (small collections, seconds) and backfills `isDeleted`; the previous build would
  then report "incompatible index" if restarted, so do not roll back without reverting indexes.
- Verification: unit (`tests/db-indexes.test.mjs`: every unique index soft-delete aware, backfill
  on startup only, migration of the previous definition, refusal of anything else and of
  read-only mode; `tests/audit-fields.test.mjs`; `tests/privacy-fulfilment-db.test.mjs`:
  deleted account hidden from reads and flagged); 208 unit cases, coverage 57.8 / 89.5 / 62.8.
  End to end on a disposable MongoDB 8 replica set seeded with the previous `users` and
  `refresh_tokens` unique indexes and a user document without `isDeleted`: the server start
  replaced both indexes (18 unique indexes soft-delete aware afterwards) and backfilled the legacy
  row; registering a live address twice still yields one account; a caregiver deleted through a
  privacy request is flagged `isDeleted`/`deletedAt`, hidden from audited reads, signed out
  (`SESSION_REVOKED`), shown as "(deleted)" by `privacy-admin show`; registering the same e-mail
  again returns 202 and creates a new unverified account beside the deleted row; the old password
  no longer signs in; the circle roster is intact for the admin. No pilot-database write was made.
- Commit `a448122`; quality runs 50475537736 and 50475534400 passed.

## Phase 3 account security — 19 December 2026 IST

Before this change an account could not change its password or name while signed in, and a
primary admin who lost the phone holding the authenticator was locked out for good (no recovery
path and no way to enrol a new authenticator). Owner instruction: account deletion goes through
the Phase 2 privacy flow rather than a second deletion path.

- Contract REST 2.13.0: `POST /auth/login` accepts `recoveryCode` instead of `mfaCode`;
  `GET /auth/mfa/recovery-codes` (remaining count and creation time, never codes);
  `POST /auth/mfa/recovery-codes` (ten new codes, shown once, earlier set invalidated; needs an
  enrolled authenticator, 403 `MFA_NOT_ENROLLED`, and a confirmation in the last 10 minutes,
  403 `MFA_REQUIRED`); `POST /auth/password` (`PasswordChange` body, returns `Auth`);
  `PATCH /account/profile` (`ProfileUpdate`, returns `User`). `/auth/mfa/enroll` and
  `/confirm` now also replace an enrolled authenticator after a recent confirmation.
- `server/recovery-codes.mts` (new): ten codes of 12 base32 characters (60 random bits) shown as
  `XXXX-XXXX-XXXX`; input normalised (case, spaces, dashes); stored as unkeyed SHA-256 hashes, as
  refresh tokens are, so a `JWT_SECRET` rotation does not invalidate them.
- `server/auth.mts`: login with a recovery code removes that hash atomically (`$pull` guarded by
  the hash and session epoch) and counts as an authenticator confirmation; recovery code routes;
  authenticator replacement (the old secret stays until the new one is confirmed; recovery codes
  survive); password change checks the current password (422 `CURRENT_PASSWORD_INCORRECT`) and,
  with an authenticator, a recent confirmation; it bumps the session epoch, revokes every other
  session, every refresh token and pending reset codes, and renews the current session in place
  (same session id, new access token and refresh cookie) so the browser keeps its state. The
  revive-a-deleted-enrolment workaround is gone: soft-deleted enrolments no longer hold the unique
  key. Account-level audit rows (no circle): `MFA_RECOVERY_CODE_USED`,
  `MFA_RECOVERY_CODES_GENERATED`, `MFA_REPLACED`, `PASSWORD_CHANGED`, `ACCOUNT_RENAMED`.
- `server/account.mts`: display name change (trimmed, 1 to 200 characters); rosters read names
  live. `server/privacy-fulfilment.mts`: account deletion also removes recovery code hashes.
- Client: `src/AccountSecurity.tsx` (new) replaces the single authenticator card with Your name,
  Password, Authenticator (setup, "Replace authenticator (new phone)", recovery codes with remaining
  count, warning at 3 or fewer, one-time display with download and copy) and Delete account (type
  DELETE to confirm; files a privacy DELETE request with an idempotency key, shows an open request
  instead of the form, refreshes the Privacy requests list). Sign-in offers "Lost your phone? Use a
  recovery code" after `MFA_REQUIRED`, then a reminder to replace the authenticator. The shell
  asks for an authenticator confirmation on 403 `MFA_REQUIRED` from the new routes, swaps in the
  renewed token after a password change, and suggests generating recovery codes after a first
  enrolment.
- Limit (closed by the follow-up below): the in-app confirmation dialog took authenticator codes
  only, so someone without the phone whose recovery sign-in was older than 10 minutes had to sign
  out and in again with another recovery code.
- Verification (local, targeted): 213 unit cases (5 new in `tests/account-security.test.mjs`:
  code shape and uniqueness, normalisation and hashing, contract bodies and responses, form rules,
  open deletion request), coverage 57.3 / 89.6 / 62.8, contract check, both typechecks, ESLint,
  Prettier. Mocked browser, desktop and mobile Chromium: 2 new tests (recovery-code sign-in
  toggle and request body; Account security rename, recovery code generation, wrong and correct
  password change, deletion request appearing in Privacy requests) plus the existing Account
  security and MFA sign-in tests, 8 passed. End to end with the real server on a disposable
  MongoDB 8 replica set: rename (trimmed, visible in another member's roster, blank refused,
  audited); recovery codes refused before enrolment, ten after confirmation, `no-store`, stored as
  hashes only, refused with a stale confirmation; recovery sign-in with a lower-case spaced code,
  reuse refused, 9 left, admin snapshot allowed; authenticator replaced with codes kept, refused
  when the confirmation is stale; password change refused without recent confirmation, with a
  wrong or unchanged password and a short one, then succeeds keeping the same session id with a
  new refresh cookie, while the old access token, another session and the old refresh cookie get
  401 `SESSION_REVOKED` and the old password no longer signs in; deletion request filed once for
  a repeated idempotency key and listed as PENDING. The sign-in limits (8 per address per 10
  minutes, 30 auth requests per minute per address) stopped the test's own repeated sign-ins until
  it reset its disposable counters and paced itself. No pilot-database write was made.
- CI: commit `2c3890e`; quality runs 50477901221 and 50477897668 passed.

## Phase 3 follow-up: recovery code at the confirmation prompt — 19 December 2026 IST

Owner decision 19 Dec: let the in-app confirmation accept a recovery code, as sign-in does, and
after a recovery sign-in open Account security with the replacement already started. Not chosen:
a longer confirmation window after recovery sign-in (narrows the gap without closing it).

- Contract REST 2.14.0: `POST /auth/mfa/step-up` takes exactly one of `code` or
  `recoveryCode`.
- `server/auth.mts`: one helper spends a recovery code for sign-in and confirmation (hash, session
  epoch and enrolment guard, atomic `$pull`, audit `MFA_RECOVERY_CODE_USED` with `purpose`);
  step-up with a recovery code sets the session's confirmation time like a TOTP code.
- Client: the "Confirm your identity" dialog has the sign-in toggle ("Lost your phone? Use a
  recovery code" / "Use my authenticator app instead") and a specific refusal message. After a
  recovery sign-in with a circle, Account security opens with "Replace your authenticator" shown
  and the Authenticator heading focused; without a circle the previous reminder stays.
- Verification (local, targeted): 213 unit cases (the account-security contract case extended),
  contract check, both typechecks, ESLint, Prettier. Mocked browser, desktop and mobile Chromium:
  the auth suite, 32 passed, including one new test. End to end with the real server on a
  disposable MongoDB 8 replica set: stale confirmation refused; both or neither field 400; wrong
  code 422 with nothing spent; lower-case spaced code accepted, session confirmed, 9 left, audited
  `STEP_UP`; authenticator replaced afterwards; used code refused at the prompt (422) and at
  sign-in (401); TOTP confirmation unchanged and recovery sign-in audited `SIGN_IN`; an account
  without an authenticator refused 403 and the admin's codes untouched. No pilot-database write.

## Phase 4a offline read-only view — 19 December 2026 IST

Before this change the `offline` event cleared the snapshot and every section showed "Workspace
unavailable". AC-06 asks for the authorized roster to stay visible, read-only, with its freshness.

- `src/offline-rules.mts` (new): sections kept offline (Overview, Medications, Team, Sync), the
  24-hour limit on offline records, and the "last synced" wording.
- `src/main.tsx`: on disconnect the in-flight loads are dropped but the last authorized snapshot
  is kept in memory (not written to storage). A banner shows "Offline · read-only" with the sync
  age and time; the header shows the recipient name instead of the selector; every action stays
  disabled; Handovers, Vault, Timeline and Notifications show "Needs a connection"; the group
  profile editor is hidden. The existing session lock still applies: without a refreshed access
  token (about 15 minutes) the view is cleared, as document 04 sets by default. Reconnect reloads
  circles and the snapshot; a revoked circle clears it (existing logic).
- `src/Groups.tsx` `OfflineTeam`: roster from the snapshot (name, role, relationship), no
  management controls. `src/CareModules.tsx` `OfflineDoses`: today's doses with their last
  confirmed status, no actions (4b adds queued actions).
- QA-OFFLINE-02 in the live suite now expects the offline banner and "Needs a connection" on
  Handovers instead of the previous full lock.
- Verification (local, targeted): 216 unit cases (3 new in `tests/offline-rules.test.mjs`),
  coverage 57.3 / 89.7 / 62.9, contract check, typechecks, ESLint, Prettier, build. Mocked
  browser, desktop and mobile Chromium: the whole suite, 34 passed, including one new test
  (network loss keeps Overview, Team and Medications read-only with freshness and no management
  or dose actions; Vault needs a connection; reconnect reloads circles and the snapshot). The live
  QA-OFFLINE-02 change runs on the next full regression.
- Open in Phase 4: durable dose queue and overlay (4b), reconnect replay with conflict review and
  revoked purge (4c). Not planned: offline access after a page reload (tokens are memory-only).
- CI: commit `7176936`; quality runs 50481538348 and 50481534996 passed.

### Phase 4a fix: real connection loss — 19 December 2026 IST

Owner report after deploying `55349b0`: DevTools "Offline" showed the offline view, but dropping the
internet connection did not. Cause: the view was entered only from the browser's `offline` event,
which does not fire while the network adapter stays connected (Wi-Fi or hotspot without
internet). The background sync check then failed with a network error, and the snapshot loader
treated that as an ordinary failure, cleared the snapshot and showed "Workspace unavailable".

- `src/offline-rules.mts`: `ConnectionError` for a fetch that could not reach the server (network
  failure or request timeout; a deliberate abort is not one).
- `src/main.tsx`: any request failing that way enters the offline view (once, with one notice); the
  snapshot loader keeps the snapshot on such failures. While offline, `/health/live` is checked
  every 10 seconds; only its own JSON answer (`status: ok`) returns the app to online, which
  reloads circles and the snapshot as before. `vite.config.ts` proxies `/health` in development.
- Verification (local, targeted): 217 unit cases (one new: failure classification), preflight
  (coverage 57.4 / 89.7 / 63.0, build), mocked browser suite 36 passed including a new test where
  the server becomes unreachable while `navigator.onLine` stays true: offline view within one
  sync check, roster still readable, back online within one health check.

## Branding: Ovi and the loading screen — 19 December 2026 IST

Owner decision 19 Dec: present the app as **Ovi** with the Care ring mark, following the brand kit
(now `assets/brand/BRAND.md`), and show a loading screen with the logo rotating. Provisional until
the trademark check; done as one branch and pull request so it can be reversed in one step.

- Brand files copied to `assets/brand/` (source) and `app/public/` (served); SVGs checked for
  scripts and external references (none). `carecircle-logo.png` removed from `app/public/`.
- `index.html`: SVG favicon with dark-mode colours, PNG fallback, touch icon, theme colour, title
  "Ovi — Staging", and a boot loader inside `#root` that shows until the app script replaces it.
- `public/boot.css` (new): loader styles, a separate file because the Content Security Policy
  allows only same-origin stylesheets. The six arcs turn (1.6 s per turn) around the still dot;
  `prefers-reduced-motion` stops the turn.
- `src/Brand.tsx` (new): `Brand` (replaces three copies of the brand block) and `Loader`, used while
  the session is checked, while a care workspace opens and while it loads.
- User-facing text "CareCircle" → "Ovi": footers, emails (verification, reset, digest; default
  sender name), API docs page, recovery codes file, server log lines, QA report titles.
  `server/identity.mts` `otpauthUri` builds the enrolment URI with issuer "Ovi"; only new
  enrolments show the new label, existing secrets keep working. Infrastructure identifiers are
  unchanged (repository, packages, `CARE_CIRCLE_*`, `X-CareCircle-QA-Run`, databases, services).
- Verification (local, targeted): 218 unit cases including the new issuer case and updated email,
  digest, QR and recovery-file expectations; preflight; mocked browser suite including a new test
  (loader visible with the turning ring while the session check is held, still under reduced
  motion, removed afterwards; title, SVG favicon, "ovi" wordmark, Ovi footer), 38 passed. Built app
  under the real server and Content Security Policy on a disposable replica set: loader styled
  and turning, icons and `boot.css` served with the right types, no policy violations.
- Follow-ups: QA-VIS-01 signed-out screenshots will differ (new mark and wordmark) until refreshed
  from a reviewed full-regression artifact. If the `pilot` environment or Render sets
  `EMAIL_FROM_NAME=CareCircle`, change it to Ovi (the code default only applies when unset).

## Phase 4b offline dose queue — 19 December 2026 IST

AC-07: an offline dose acknowledgement is saved durably, shown as pending without being taken for
the confirmed state, cannot be recorded twice, and reconciles with the canonical record.

- `src/dose-queue-rules.mts` (new): queue entry shape checked field by field (only
  LOG_MEDICATION_DOSE, Taken or Skipped, with the reasons the server requires); replay command with
  the original key, version and payload; one entry per dose; oldest-first replay; seven-day expiry;
  failure handling (connection, 401, 429 and 5xx stop the replay and keep the entry; any other
  refusal marks it NEEDS_REVIEW and it is never resent); overlay and review wording.
- `src/dose-queue.mts` (new): IndexedDB `carecircle-dose-queue-v1`, one AES-GCM record per action
  under a non-extractable key, bound to SHA-256 of the account (not the session) so an action
  survives the 15-minute session lock and is sent after the same person signs in again; another
  account can neither read nor send it. Web Locks serialise access across tabs. As with the retry
  journal, this hides contents from casual inspection only.
- `src/CareModules.tsx`: one `askDoseAck` for the online and offline questions (confirmation,
  skip reason, late reason, claim acknowledgement); `PendingDose` overlay; the online dose card and
  the offline list hide Taken, Skipped, Claim, Release and Correct while an entry exists.
- `src/main.tsx`: the overlay appears only after the record is committed (a storage failure says
  nothing was recorded); replay after sign-in, on reconnect and every 30 seconds while entries
  wait, with counts-only notices; the snapshot reloads after a successful send; Sync lists entries
  with plain review reasons, "Send now" and confirmed Discard; signing out warns about unsent
  actions and deletes them (session expiry does not).
- Verification (local, targeted): 224 unit cases (6 new in `tests/dose-queue-rules.test.mjs`),
  coverage 58.1 / 90.0 / 63.9, preflight and build. Mocked browser, desktop and mobile Chromium:
  the whole suite, 44 passed, including 3 new tests (offline Taken stored encrypted with a
  non-extractable key, pending overlay, no duplicate buttons, sent once on reconnect with
  If-Match and key, queue emptied; a 409 refusal shown as needs review, not resent, discard
  cancelled then confirmed; storage unavailable shows no success). End to end with a real
  browser, the real server and a disposable MongoDB 8 replica set: two doses recorded offline;
  the admin recorded the second online meanwhile; on reconnect the first became TAKEN by the
  caregiver with the offline tap time (recorded time later), the second was refused and listed for
  review with its reason, the admin's record untouched; a reload did not resend it.
- Open (4c): revoked circle purge (AC-05) with the authoritative state shown next to a refused
  action, account switch handling for another account's stored entries, multi-tab refresh.

## Phase 3 follow-up: where recovery codes come from — 19 December 2026 IST

Pilot feedback: choosing "Lost your phone? Use a recovery code" at sign-in gave no hint where the
code comes from, and setting up an authenticator did not hand out codes (they were opt-in in
Account security), so most accounts with two-step sign-in had none.

- Setup: confirming the first authenticator now issues the 10 recovery codes straight away (the
  confirmation counts as a fresh second factor) and shows "Save your recovery codes" with
  download (`ovi-recovery-codes.txt`), copy and "I have saved them". If issuing fails, the
  authenticator stays enabled and the earlier reminder points to Account security. Replacing an
  authenticator keeps the existing codes, as before. No API change.
- Sign-in and the "Confirm your identity" prompt: in recovery-code mode a short explanation says
  what the codes look like, where they were saved, that each works once, and that without saved
  codes the authenticator app is needed (contact the pilot team). The toggle link now sits on its
  own line above the submit button instead of beside it.
- Reminder: after a normal sign-in with two-step sign-in on, the app checks the recovery code count
  and shows a notice when none are left (accounts set up before codes existed) or three or fewer.
- `src/RecoveryCodeList.tsx` (new) is the one code list used by setup and Account security.
- Verification (local, targeted): typecheck, lint, format, 224 unit cases; mocked browser, desktop
  and mobile Chromium: new `tooling/e2e/recovery-codes.spec.mjs` (help text and layout, codes at
  first setup with exact call order, reminder with no codes), 6 passed; `auth.spec.mjs` 48 passed.
- Open: there is no operator procedure yet to reset two-step sign-in for someone with neither
  phone nor codes; until one exists, such an account cannot sign in.

## Phase 4c offline replay, revoked purge, account switch and tabs — 19 December 2026 IST

Completes Phase 4 (AC-05; the open items of 4b). Reconnect order stays: session first, then the
authorized circles and snapshot, then replay, then the canonical records again (document 03).

- `src/dose-queue-rules.mts`: `replayFailure(status, code)` now has three outcomes. 403
  `NOT_GROUP_MEMBER` or `CONSENT_REQUIRED` is **revoked**; 403 `MFA_REQUIRED` now stops the replay
  and keeps the entry (it was marked for review, although it is a step-up, not a refusal); other
  refusals still go to review. Counts-only wording for the revoked notice and the account
  question; `currentRecord` for the canonical state next to a refused action.
- Revoked purge (AC-05), `src/main.tsx` replay: the server reauthorizes each action (membership is
  checked before the dose is read for change, so a removed member gets 403 and nothing is
  written). On a revoked answer the entry and every other entry of that circle, including ones
  under review, are removed without being sent, and the authorized circles are reloaded, which
  drops the revoked circle's snapshot. The notice gives only a count. The circle list itself is
  not used to purge, because it leaves out circles that only need an authenticator confirmation.
- Refused actions: after a replay with sent or refused entries the snapshot reloads, and Sync shows
  "Current record: Taken at … by …" under each refused action.
- Account switch: on sign-in (and session restore) the app counts records another account left on
  this browser. If there are any, the user is asked (counts only) to delete them or to Cancel,
  which signs this account out so the other one can sign in and send them. They are never sent
  by another account (the encryption binding already prevented reading them).
- Tabs: queue changes and completed sends are announced on a BroadcastChannel (no contents);
  other tabs reload their queue and, after a send, their snapshot. A Web Lock lets only one tab
  replay at a time. "Send now" replays interactively, so an authenticator prompt can appear.
- Verification (local, targeted): 227 unit cases (3 new, 1 extended), preflight (coverage
  58.3 / 90.1 / 64.0, build). Mocked browser, desktop and mobile Chromium: 3 new tests (revoked
  purge; another account's action kept on Cancel and deleted on confirmation, never sent; two
  tabs) and the refused-action test now checks the current record. Whole suite 56 tests: 48
  passed in one run that overlapped the preflight build; the 8 desktop failures were timeouts
  under load and all passed when rerun alone (one, the fixture-entry test, 8 of 8 repeats).
- Not planned: offline access after a page reload; offline actions other than doses.
- CI: commit `129ac27`; quality runs 50492013664 and 50492017191 passed.

## Phase 5a recipient profile and SOS card — 20 December 2026 IST

First increment of Phase 5 (APP-02, AC-09). No contract change: `Recipient.dob`, `gender` and
`Group.insurance` were already in REST 2.14.0 but the app neither edited nor showed them.

- `server/recipient-rules.mts` (new, pure): the recipient sub-document after an edit. Date of
  birth is null (unknown) or a real calendar date, not after today in the circle's timezone and
  not more than 130 years before it; gender and blood group must be in their sets; allergy and
  condition lists keep null (unknown), `[]` (none known) and listed apart, trimmed, repeats stored
  once. A field left out of an edit keeps its stored value and nothing is defaulted. Preferred
  hospital and insurance fields are trimmed; blank means unknown and an empty insurance object is
  stored as null. The review mark still cannot be set by a client and is cleared by any edit.
- `PATCH /groups/{groupId}` uses these rules in place of the previous spread of the request body
  (which stored recipient values as sent). Error codes are unchanged: `SYNTHETIC_DATA_ONLY`,
  `SYNTHETIC_PHONE_REQUIRED`, `VALIDATION_FAILED`.
- `src/sos-rules.mts` (new, pure): the SOS card's rows. Eight fields always appear (date of birth
  with age, gender, blood group, allergies, conditions, preferred hospital, doctor, insurance);
  an unrecorded one reads "Unknown" and is styled apart, an empty list reads "None known". Doctor
  is the highest-priority emergency contact in the Doctor category. The same card serves the
  offline view.
- Overview → Edit recipient and emergency contacts: date of birth (optional, bounded like the
  server), gender, and an insurance group (insurer, policy number, TPA test phone).
- Tests: `tests/recipient-rules.test.mjs` (12 cases), `tests/sos-rules.test.mjs` (7 cases,
  including that form and server agree on the date limits), mocked browser
  `tooling/e2e/recipient-profile.spec.mjs` (Unknown on all eight fields, then a save that sends
  only what was entered).
- Verification: commit `805b7fe`, targeted QA run 50600575294 on `qa/verify-mocked-browser`
  passed: preflight (contracts, syntax, ESLint, Prettier, TypeScript, coverage-gated unit tests,
  build) and the mocked browser suite on desktop and mobile Chromium, Firefox and WebKit,
  including the new profile test. Earlier candidates failed on a lint finding (`4bdeb3e`, run
  50599273421) and on the new test's own selector (`71dd15b`, run 50599691309; the other 112
  tests passed); both were corrected in source. The authoring environment could not install
  packages, so only the 19 new unit cases were run locally. Not run: the MongoDB-backed QA
  suites and the live browser suite, which follow at the next full regression.
- Not in this increment: recipient details and consent choice at circle creation (5b); real
  phone numbers and real patient data stay out of the synthetic pilot.

## Phase 5b consent steps at circle creation — 20 December 2026 IST

Second increment of Phase 5 (APP-02, AC-09), built to the flow the owner approved on 20 Dec.
Contract REST 2.15.0: `Snapshot.consent` (new optional `ConsentSummary`); `POST /groups` request
schema unchanged, the server now accepts more of what it already described.

- Creation is three steps on one card: (1) circle and recipient name; (2) optional health
  details (date of birth, gender, blood group, allergies, conditions), all Unknown to start, with
  "Skip for now"; (3) a test notice, the consent choice ("I am the person receiving care" or "I
  am acting for them with their agreement") and the synthetic-data confirmation. Back keeps what
  was typed. Nothing is sent before the last step, so leaving early creates nothing. Retry of an
  uncertain request reuses the same idempotency key and body as before.
- `POST /groups` accepts the optional recipient details (validated by `recipient-rules.mts`;
  anything left out is stored as unknown) and consent of type `SELF` or
  `AUTHORIZED_REPRESENTATIVE` with notice `synthetic-v1` and scope `SYNTHETIC_TEST_ONLY`
  (`server/consent-rules.mts`). `OTHER_REVIEWED`, any `authorityRef`, another notice or scope
  still answer 422 `CONSENT_REQUIRED`: the pilot collects no proof of authority. Contacts,
  hospital and insurance at creation still answer 422 `SYNTHETIC_DATA_ONLY`; they are added from
  the profile form.
- `GET /groups/{groupId}/snapshot` returns `consent`: authority type, notice version, recorded
  time and recorder id of the circle's active consent record (already loaded by the scope check,
  so no extra query). Evidence and scope text are not returned. Records without a usable type or
  time are omitted, which also covers circles seeded by QA fixtures.
- Overview shows one line under the SOS card, e.g. "Consent recorded 20 Dec 2026 by Asha, acting
  for the recipient with their agreement · notice synthetic-v1". The recorder's name comes from
  the snapshot roster and is left out once that member is gone. Existing circles show their
  stored record ("as the person receiving care").
- Joining members are not asked for consent; it is recorded once, by the creator.
- Tests: `tests/consent-rules.test.mjs` (6 cases), `tests/onboarding-rules.test.mjs` (7 cases,
  including that form and server agree on notice, scope and authority types), mocked browser
  `tooling/e2e/circle-creation.spec.mjs` (full three-step creation; skip path and a refused
  request).
- Verification: commit `7e17ec3`, targeted QA run 50611830524 on `qa/verify-mocked-browser`
  passed on the first candidate: preflight (contracts, syntax, ESLint, Prettier, TypeScript,
  coverage-gated unit tests, build) and the mocked browser suite on desktop and mobile Chromium,
  Firefox and WebKit, including the two new creation tests.
- Not verified here: the layout of the three steps was not viewed in a browser in the authoring
  environment (no package install); the mocked browser suite exercises it but does not judge
  appearance. The MongoDB-backed QA suites and the live browser suite follow at the next full
  regression; the live suite's own circle-creation steps need the extra Next clicks if it
  drives the form.

## Documents 02–04 amended for the v1 scope — 20 December 2026 IST

Documentation only; no code or contract change. Documents 02, 03 and 04 now describe v1 without
Redis, BullMQ or Socket.IO, as decided on 16 and 19 December.

- 02: stack summary, architecture diagram, job section and environment section rewritten for
  outbox plus polling and the reconcile worker; new "v1 scope amendment" section (change
  delivery, jobs, the optional Redis sign-in throttle, expected latency, later release).
- 03: the real-time section opens with the v1 polling contract (`sync-status`, 5-second poll,
  snapshot reload); the socket protocol text is kept and marked as later-release design, as is
  `contracts/asyncapi.json`.
- 04: authorization text no longer refers to a Redis cache; the dependency failure matrix has
  rows for a stalled reconcile pass, the optional throttle and a failed sync poll in place of
  the Redis and socket rows; new "v1 scope amendment" section.
- Each statement about current behaviour was checked against the source (`server/index.mts`
  sync-status route, `server/outbox.mts`, `server/reconcile.mts`, `server/redis.mts`,
  `src/main.tsx` poll interval, `.github/workflows/pilot-reconcile.yml`).

## Real-flow switch R1 (server) — 20 December 2026 IST

Owner request, 20 December: remove the synthetic-data checks from function and UI so the app can
take real users, behind one environment variable; keep the database name. Owner decisions the
same day: existing pilot accounts and circles stay visible in the real flow; the vault accepts
uploads without virus scanning in the real flow, with a warning; anyone with a verified email
may register in stage and production. This increment is the server half. No contract change.

- `server/app-env.mts` (new): `APP_ENV` is `dev` (default when unset), `stage` or `production`;
  any other value stops the process. `dev` is the synthetic flow, the other two the real flow.
  QA infrastructure (`CARE_CIRCLE_STAGE=synthetic-qa`) and `NODE_ENV=test` refuse a real flow.
  Every rule that differs between the flows asks this module; `CARE_CIRCLE_STAGE` keeps its
  meaning as the infrastructure selector (hosted Atlas or QA) and the database name is unchanged.
- What the real flow changes:
  - Account email: any well-formed address (ownership still proved by the emailed code) in
    place of fictional or allow-listed addresses. `CARE_CIRCLE_PILOT_EMAILS` is ignored.
  - Phone numbers (emergency contacts, insurance helpline): international format, `+` and 8–15
    digits, in place of the reserved fictional range; refusals answer `VALIDATION_FAILED`.
  - Consent at circle creation: notice `v1-draft`, scope `CARE_COORDINATION` (the test notice is
    refused). The notice text is a draft until legal review.
  - Records: new users and circles are stored with `synthetic: false`, and lookups no longer
    filter on the flag, so pilot records stay usable. In `dev` every lookup still requires
    `synthetic: true`, exactly as before.
  - Email: notification digests reach any verified registered address; footers drop the
    synthetic-pilot wording. Fictional `@example.test` addresses are still never emailed.
- Same in both flows: MFA for administrators, role checks, a client can never set a review mark
  (the code is still named `SYNTHETIC_DATA_ONLY`), contacts, hospital and insurance are not
  accepted at circle creation, and `VAULT_SCANNER=none` stores files as `NOT_SCANNED`.
- `/health/live` adds `dataMode` (`synthetic` or `real`) for the client. The startup line names
  `APP_ENV` and the flow. The seed fixture refuses to run outside `dev`.
- Internal names that contain "synthetic" but are stored or derived values are unchanged, since
  renaming them would invalidate existing data: the challenge purposes `SYNTHETIC_VERIFY` and
  `SYNTHETIC_PASSWORD_RESET`, the authenticator key label, the Redis namespace and the database
  name.
- Deployment: `render.yaml` and `.env.example` set `APP_ENV=dev`; the reconcile workflow reads
  the `APP_ENV` variable of the `pilot` environment (dev when unset) and must match the service.
- Tests: `tests/app-env.test.mjs` (9 cases: parsing and guards, record visibility, phones,
  emails, contacts and insurance under each flow, consent terms, email reach).
- Verification: commit `cfa63c7`, targeted QA run 50617115821 on `qa/verify-mocked-browser`
  passed: preflight (contracts, syntax, ESLint, Prettier, TypeScript, coverage-gated unit tests,
  build) and the mocked browser suite on four browsers. The first candidate (`d845fc1`, run
  50616768136) failed one unit case that pins the scanner policy's error text; the text was
  restored. Not run: the MongoDB-backed QA suites and the live browser suite.
- Not done here, and required before `APP_ENV` is set to `stage` or `production` anywhere: the
  client still renders the synthetic flow (banner, "Fictional" labels, fictional phone patterns,
  the synthetic tick box and test consent terms), so circle creation would be refused (R2).
- Risks the switch does not remove (recorded for the production decision): no legal or privacy
  review (DPDP Act); deletion is soft-delete only; Atlas M0 has no backups; uploads are not
  virus-scanned; the per-address sign-in limit is per process. The real-flow code paths against
  MongoDB are covered by unit cases only until a full regression runs with a real-flow profile.
- Stage accepts the fixed test code `111111` for verification, reset and MFA (see the test-code
  note below): an account-takeover vector on whatever data stage holds. Dev-only is the safer
  setting if real people test in stage; say so and it becomes dev-only.

## Test sign-in code for dev and stage — 20 December 2026 IST

Owner request: in `dev` and `stage` the app should accept a fixed code so a tester need not read
the emailed code or open an authenticator. Asked for `1111`; the request contract requires codes
of at least 6 characters and an exactly-6-digit MFA code, so the code is **`111111`** (six ones).
Never accepted in `production`. No contract change.

- `server/app-env.mts`: `TEST_CODE = '111111'`, `testCodeActive()` (true for dev and stage) and
  `acceptsTestCode(code)`.
- Where `111111` is accepted (dev and stage only): email verification (`POST /auth/verify`),
  password reset (`POST /auth/password-reset/confirm`), MFA at sign-in (`mfaCode`) and MFA
  step-up (`POST /auth/mfa/step-up`). For verification and reset it satisfies an already-issued,
  unexpired challenge without the emailed code; for MFA it stands in for the authenticator code.
  Recovery codes are unchanged.
- Startup logs one line naming it; in `stage` (real data) that line is a security warning.
- Tests: `tests/app-env.test.mjs` adds the dev/stage/production matrix and that only the exact
  string `111111` is accepted. Endpoint behaviour is exercised by the MongoDB-backed auth suite
  (not run in the authoring environment or the mocked-browser branch). Verified: commit
  `efc5b0d`, targeted QA run 50620783361 passed (preflight with the new unit cases and the
  mocked browser suite on four browsers).

**Security note (recorded for the production decision):** in `stage` the real flow accepts any
email and is internet-reachable, so `111111` lets anyone verify an address they do not own and —
through password reset — take over any account in that environment. Keep only disposable test
accounts in `stage`; never point `APP_ENV=stage` at an environment holding data that matters.
Production is unaffected (the code is refused there).

## Real-flow switch R2 (client) — 20 December 2026 IST

Client half of the switch. No contract change (`/health/live` is outside the OpenAPI contract).

- The app asks `/health/live` once at start and renders the flow the server reports (`dataMode`).
  The answer is remembered in the browser for the next visit so the right wording shows at once;
  on a first visit a short loader shows until the answer (or a 4-second timeout) arrives. If the
  server cannot be reached and nothing is remembered, the synthetic wording is used: it is the
  cautious one, and the server enforces its own flow regardless.
- `src/app-mode.mts` (new, pure) holds everything that differs: 36 pieces of wording per flow,
  the phone field pattern and the consent terms. `src/app-mode-store.ts` (new) shares the flow
  with components (`useWording`, `useDataMode`).
- Real flow, compared with the synthetic one:
  - No "Synthetic staging" banner, footer or sidebar note and no "Fictional…" labels; the page
    title is "Ovi". A short "not an emergency or medical service" line and "In an emergency
    call 112" stay, because they remain true.
  - Registration hint asks for a reachable email in place of a fictional or invited one.
  - Phone fields (emergency contacts, insurance helpline) take international format; public
    112/108/102 still work for contacts.
  - Circle creation shows the care-coordination notice `v1-draft` with the agreement box "I
    have read this notice and agree to it." and sends `v1-draft` / `CARE_COORDINATION`. The
    notice text is a draft for legal review.
  - Vault: the fictional-files confirmation becomes "I confirm I may share this document with
    this circle."; the not-virus-scanned warning stays, reworded (owner decision 20 Dec).
  - The "Use existing test fixture token" entry on the sign-in card is not offered.
- Synthetic flow: wording unchanged apart from the consent notice and vault note now using the
  shared text; the emergency-contact phone field gained the same pattern the server enforces.
- Tests: `tests/app-mode.test.mjs` (7 cases: flow parsing, client/server agreement on flow
  names, consent terms and phone rule, complete wording for both flows, no synthetic or test
  wording in the real flow), mocked browser `tooling/e2e/real-flow.spec.mjs` (real flow from
  sign-in to a created circle with no synthetic wording on any step; synthetic flow reported by
  the server).
- Verification: commit `ff4db43`, targeted QA run 50618987394 on `qa/verify-mocked-browser`
  passed on the first candidate: preflight (contracts, syntax, ESLint, Prettier, TypeScript,
  coverage-gated unit tests, build) and the mocked browser suite on desktop and mobile Chromium,
  Firefox and WebKit, including the two new real-flow tests and every existing synthetic-flow
  test unchanged.
- Still worded for the pilot in both flows (not changed here): the recovery-code help line
  ("contact the pilot team") and the API documentation page, which is not served in production
  builds.
- Not verified here: the real flow has not been run against a real server and database, and
  its screens were not viewed in a browser. Before any deployment moves to `stage`: deploy this
  commit with `APP_ENV=dev`, check the synthetic flow still works, then switch the variable on
  the Render service and the `pilot` environment together and walk through sign-up, circle
  creation, a contact with a real number and a vault upload.

## On-time reminder trigger — 24 December 2026 IST

Finding: `pilot-reconcile.yml` is scheduled every 10 minutes, but GitHub started it only every 3 to
10 hours between 20 and 24 December. Dose reminders are created only within 45 minutes of the
dose, so most would never have been created; other alerts arrived hours late.

- `server/reconcile-trigger.mts` (new): `POST /internal/reconcile` with a bearer secret starts one
  pass of `server/reconcile.mjs` in its own process and answers 202 at once. One pass at a time,
  at most one a minute. Off unless `RECONCILE_TRIGGER_SECRET` (32+ characters) is set; the secret
  is compared in constant time and can only start a pass. Not part of the OpenAPI contract.
- An external scheduler calls it every 5 minutes (app/README "On-time reminders"). The GitHub
  workflow stays as a backup; overlapping passes claim each email and outbox event first.
- Tests: `tests/reconcile-trigger.test.mjs` (4 cases). Commit `802f82d`, targeted QA run
  51608572478 passed (preflight and the mocked browser suite on four browsers).
- Owner decision, 24 December: the `111111` test code stays accepted in `dev` and `stage`.
- Owner setup needed before this has any effect: the secret on Render, a deploy, and the
  scheduler job. Not yet verified on the hosted service.

## Six-digit email codes — 24 December 2026 IST

Finding (manual browser QA on stage): the Verify and reset forms required exactly eight digits, so
the six-digit test code `111111` could never be submitted. Owner decision: six digits everywhere.

- `CHALLENGE_CODE_DIGITS` in `server/challenge-policy.mts` is the one server definition: generation,
  the email template and the reset check use it. The client mirrors it in
  `src/identity-code-rules.mts`, and a unit case keeps the two equal. No contract change (the
  contract requires at least 6 characters).
- Six digits are 100 times easier to guess than eight, so entries are now also limited to 30 per
  account, purpose and UTC day, besides 8 per ten minutes. Trade-off: someone who knows an address
  can use up its entries and delay that person's reset until the next UTC day.
- Refused codes, wrong sign-in details and rate limits read as plain sentences, not error codes.
- A reload while a code is awaited returns to that step with the address and resend countdown.
  `sessionStorage` holds the step, address and time for up to an hour; never a password or code.
- Eight-digit codes emailed before the deploy stop working; they live ten minutes, so use Resend.
- Tests: `tests/identity-code-rules.test.mjs` (new), updated email, identity-lifecycle and mocked
  browser cases. CI not yet run on this change.

## Reminder trigger opened as a plain GET — 24 December 2026 IST

Owner request, 24 December: the scheduler link must be an open GET, so it keeps working without a
token that could expire. This replaces the secret-protected POST from earlier the same day
(`802f82d`, on Render from 51c50ec). `RECONCILE_TRIGGER_SECRET` is no longer read; delete it from
Render if it was added.

- `GET /internal/reconcile` needs no credential, reads nothing from the request and returns only
  `status` and `lastPass`. At most one pass starts every 4 minutes, so public calls cannot cause
  more passes than the 5-minute schedule. Email stays bounded by opt-in, claims and the daily limit.
- The link exists only on a hosted deployment (`CARE_CIRCLE_PUBLIC_ORIGIN` set), never in QA.
- Accepted risk: anyone who finds the link can see whether the last pass succeeded and start one.
- Tests: `tests/reconcile-trigger.test.mjs` (4 cases, including a 1,000-call flood).
  Commit `78d6244`, targeted QA run 51615053408 passed. Not yet verified on the hosted service.

## Stage identical to production — 24 December 2026 IST

Owner request: stage and production must behave identically; only `dev` keeps the synthetic
rules. Stage was still refusing real work emails with `SYNTHETIC_IDENTIFIER_REQUIRED` and showing
the "Synthetic staging • No real patient data" banner because the Render service still ran
`APP_ENV=dev` (R3 was never done).

- `server/app-env.mts`: `testCodeActive()` is now true only for `dev`; `111111` is refused in
  stage and production. This removes the stage account-takeover vector recorded on 20 Dec.
- `server/index.mts`: the stage-only security warning at startup is gone (no longer possible).
- `render.yaml`: `APP_ENV=stage` (R3). The Render dashboard value and the GitHub `pilot`
  environment variable `APP_ENV` must be set to `stage` too; neither is changed by a commit.
- With `APP_ENV=stage` the existing real flow applies: any well-formed email, international
  phone numbers, the `v1-draft` consent notice, no synthetic banners or "Fictional" labels.
- Tests: `tests/app-env.test.mjs` test-code matrix is now dev only. Local targeted run: app-env,
  app-mode and identity-code-rules (22 pass), typecheck, ESLint and Prettier on changed files.

## Recovery codes by email, privacy card and stale consent terms — 24 December 2026 IST

Owner reports from stage after the switch to `APP_ENV=stage`:

- **`CONSENT_REQUIRED` after giving consent.** The server ran the real flow, but a tab opened
  before the redeploy still rendered the remembered synthetic flow and sent `synthetic-v1` /
  `SYNTHETIC_TEST_ONLY`. The client now asks `/health/live` again whenever the page becomes
  visible, and a `CONSENT_REQUIRED` answer at circle creation reloads the flow, clears the
  agreement box and asks the user to read the (updated) notice and agree again.
- **Privacy card during sign-up.** The onboarding screen ("How would you like to get started?")
  now shows privacy requests only behind a collapsed "Privacy and your data" link, so an account
  without a circle can still export or delete itself.
- **Recovery codes by email (REST 2.16.0).** `POST /auth/mfa/recovery-codes` also emails a
  backup copy of the new codes to the account's verified address when email delivery is set up
  and the address is reachable (never @example.test). It spends one send of the shared daily
  budget; the send runs in the background and a failure never fails the request. The response
  gains optional `emailed: true`, and the codes screen then says a copy is on its way.
  Security trade-off (owner decision): whoever controls the mailbox and knows the password can
  now pass two-step sign-in with an emailed code.
- Tests: `tests/email.test.mjs` adds the recovery-code email and its budgeted delivery. Local
  targeted run: email, app-mode, app-env, auth-types unit tests (35 pass), typecheck, contract
  check, ESLint, Prettier, and the mocked browser specs auth, circle-creation, real-flow and
  recovery-codes on desktop Chromium (33 pass).

## Recovery codes emailed only on request — 24 December 2026 IST

Owner decision: replace the automatic recovery-code email with an "Email me a copy" button.

- REST 2.17.0: the optional `emailed` field of `MfaRecoveryCodes` (2.16.0) is removed, and
  `POST /auth/mfa/recovery-codes` no longer emails anything. New `POST
  /auth/mfa/recovery-codes/email` with `{ codes }` (1–10 codes) returns 204 after starting the
  send. Every code must be one of the caller's current unused codes (422
  `RECOVERY_CODES_MISMATCH`), so the endpoint cannot carry arbitrary text or old codes. It sends
  only to the account's own verified, reachable address; 503 `EMAIL_UNAVAILABLE` without email
  delivery, an unreachable address or a spent daily budget. Limited to 3 requests per account
  per 10 minutes; each request records `MFA_RECOVERY_CODES_EMAILED` (count only, no codes).
- Client: the codes screen (authenticator setup and Account security) has an "Email me a copy"
  button next to Download and Copy. It sends the codes on screen, then shows "Email sent" and
  a keep-private note; a refusal is explained in plain words and the button can be retried.
- Tests: mocked browser `recovery-codes.spec.mjs` adds the button (nothing sent until pressed,
  refusal explained, retry sends the same codes). Local run: all unit tests (271 pass),
  typecheck, contract check, ESLint, and the auth and recovery-codes browser specs on desktop
  Chromium (30 pass). Not run: the MongoDB-backed auth suite for the new endpoint.

## Indian phone numbers in the real flow — 25 December 2026 IST

Owner request: Ovi operates in India only. Numbers are typed without +91 and stored with it; the
user chooses Mobile or Landline and each is checked by its own rule. Dev (synthetic flow) keeps
the reserved fictional numbers unchanged.

- Stored forms (server `server/app-env.mts` `indianPhone`, client `src/phone-rules.mts`, kept in
  step by `tests/app-mode.test.mjs`):
  - Mobile `+91XXXXXXXXXX`: exactly 10 digits, first digit 6–9 (refuses `+913221567890` and
    12-digit numbers such as `+91876756130211`).
  - Landline `+91 SS NNNNNNNN`: STD code without its 0 (2–4 digits, first 1–8) and number (6–8
    digits, first 2–9), 10 digits together. The space-separated STD code keeps the two parts
    apart so they can be shown separately; the contract (`phone`, 2–32 characters) is unchanged.
  - Public 112/108/102 for emergency contacts, unchanged.
- Client (`src/PhoneField.tsx`), used for the TPA helpline and every emergency contact in the
  real flow: a Mobile/Landline (and, for contacts, Public emergency) choice; Mobile shows a fixed
  +91 and a digits-only field (a pasted +91 or leading 0 is dropped, at most 10 digits);
  Landline shows a 0 prefix with an STD code field and a number field grouped for reading
  ("2456 7890"). Letters cannot be typed. A plain-words problem shows once the field is left,
  and saving refuses an incomplete number before any request.
- Display: contact lists and the SOS card show "+91 98765 43210" and "020 2456 7890".
- "Save contacts" appears only when a contact was added, edited or removed. Real-flow contact
  buttons read "Confirm contact" / "Reconfirm contact" (were "… test contact").
- Existing real-flow values in other formats (for example `+12025550142` saved on stage before
  this change) are refused on the next save of that list or profile until corrected.
- Tests: `tests/phone-rules.test.mjs` (new, 5 cases), updated phone cases in
  `tests/app-env.test.mjs` and `tests/app-mode.test.mjs`; mocked browser `real-flow.spec.mjs`
  covers typing, refusal, landline grouping, the saved values and the hidden Save button. Local
  run: all unit tests (292 pass), typecheck, ESLint, Prettier; the full mocked browser suite on
  desktop Chromium (35; one unrelated offline two-tab test failed once under load and passed
  3 of 3 on its own).

## Handover and SOS feedback round — 25 December 2026 IST

Owner feedback from pilot testing, all in one change.

- REST 2.18.0, recipient health lists: each allergy or condition is now an entry
  `{ name, details? }` (new `HealthEntry`: name 1–200, details 1–500) instead of a plain string.
  For an allergy the name is what causes it and details the reaction; for a condition, details
  are notes such as since when or treatment. Lists stored as strings before this read back as
  entries with that name and no details (`groupWithHealthEntries` on every Group DTO); nothing
  is migrated in place. The SOS card lists each entry on its own line with its reaction or
  details; the onboarding and profile forms have a row per entry with Add/Remove.
- Decline after acceptance: `POST /tasks/{id}/respond` with `DECLINE` is accepted while the
  assignment is pending or accepted (previously pending only, 409 `INVALID_TRANSITION`). The
  handover returns unassigned, `NOT_STARTED`, with history `DECLINED` and the reason, as before.
- Reassignment: `PATCH /tasks/{id}/assign` refuses the current assignee (422 `SAME_ASSIGNEE`)
  and needs `reason` (1–500) when the handover already has an assignee. The reason is stored on
  the `REASSIGNED` history entry and shown on the card as `reassignReason` until a decline or a
  later first assignment clears it. The assignee picker leaves out the current assignee.
- Note severity: `POST /tasks/{id}/notes` takes `severity` LOW / MEDIUM / HIGH / CRITICAL
  (LOW when omitted); notes return it. Tasks keep `noteCounts` and return `noteSummary` (total
  and per severity; UNRATED for notes from before severities, counted once from the notes).
  A collapsed card shows "N notes" with a coloured badge per severity, and View notes shows
  the count.
- Client: the handover scheduled time is a date with hour, minutes (5-minute steps) and AM/PM,
  the same on every browser. Each execution and assignment status has its own colour
  (cancelled red, completed green, unassigned amber, and so on). The handover form's vault
  document picker loads once instead of reloading on every background sync. After a confirmed
  save the screen unlocks immediately and the snapshot refreshes in the background; only the
  changed handover card waits ("Saved. Updating this handover…", at most 20 s) so it cannot send
  a stale version.
- Tests: new `tests/handover-display.test.mjs` (status tones, note counts, 12-hour time);
  recipient, onboarding, consent and SOS unit tests moved to entries. QA-BIZ-03 now starts from
  an unassigned handover and covers SAME_ASSIGNEE, the required reassignment reason, decline
  after acceptance and the stored reason; QA-EXIST-02 and the distributed-recovery reassignment
  send a reason; the main journey checks a HIGH note's severity and `noteSummary`. Local run:
  all unit tests (300 pass), typecheck, contract check, syntax check, ESLint, Prettier and the
  Vite build. Not run: the MongoDB-backed QA suites and the browser specs.

## Several numbers per emergency contact; joined phone boxes — 25 December 2026 IST

- REST 2.19.0: `Contact` gains optional `otherPhones` (up to 4 unique numbers after the main
  `phone`). Each extra number follows the same rules as the main one (Indian mobile, landline or
  112/108/102 in stage and production; fictional numbers in dev), may not repeat another number
  of the contact, and an empty list is stored as no list. Changing an extra number resets the
  contact's confirmation like any other change.
- Profile form (real flow): each contact has "+ Add another number"; every extra number has its
  own type (Mobile, Landline, Public emergency) and a Remove button. Blank extra numbers are not
  saved. The contacts list and the SOS doctor row show all numbers, the main one first.
- Phone fields: `+91` and the landline `0` are now a shaded prefix inside the input box instead
  of loose text; a landline shows "STD code" and "Number" captions above its two boxes.
- Tests: extra-number validation (`app-env`), confirmation reset (`contact-confirmation`),
  `formatContactPhones` (`phone-rules`), and the real-flow browser spec adds, removes and saves
  an extra number. Local run: all unit tests (303 pass), typecheck, contract check, ESLint,
  Prettier, and `real-flow.spec.mjs` on desktop and mobile Chromium.

## AM/PM medication times, no future document dates, larger photo previews — 25 December 2026 IST

- Medication form: Start, End (optional; leave the date empty) and the dose correction's "Actual
  reported time" use the `DateTime12` picker instead of `datetime-local`, whose clock follows the
  device locale. Recorded fixed times accept 12-hour (`8:00 AM`, `9 pm`, `9:15 p.m.`) or 24-hour
  (`20:00`) entries via `parseClock`; they are still sent and stored as `HH:mm`, and shown with
  `formatClock` in the form and the medication list.
- Vault: `documentDateInput` (server) rejects a document date after today in the circle's
  timezone, or one that is not a real calendar date, with 422 `VALIDATION_FAILED`. The upload
  form caps the date picker at today and refuses a later date before uploading.
- Preview: the browser preflight refused images over 16 MP, so a 6000×4000 (24 MP) phone photo
  showed "Preview unavailable" though `/documents/{id}/content` returned 200. The cap is now
  50 MP with sides up to 12000 px; the canvas still draws at most 1600 px.
- Tests: `documentDateInput` (`vault-rules`), `parseClock`/`formatClock` (`handover-display`),
  24 MP JPEG accepted and 81 MP refused (`preview-rules`). Local run: all unit tests (306 pass),
  typecheck, ESLint and Prettier on the changed files. Not run: the MongoDB-backed QA suites and
  the browser specs.

## Intermittent live journey repaired (tests only) — 25 December 2026 IST

- Symptom: the live journey "real login, handover mutation, persisted state, reload and logout"
  failed now and then because "No confirmation received. Retry the same action from Sync; do not
  record it again." was not on screen within five seconds of a checklist save whose answer the
  test drops (offline full regressions 51768493462 on the phone size and 51789247117 on the
  desktop size; the same commits passed in other runs).
- Cause: the test, not the app. The journey used a single-use Playwright route (`{ times: 1 }`)
  to let the save reach the server and then drop the answer. Playwright takes a used-up route
  away and switches request interception off at the very moment the app reacts to the lost
  answer by asking `/health/live`. In the failing journey that health check was sent and never
  answered; the app's own five-second limit ended it 5001 ms later (`net::ERR_ABORTED`), the app
  treated the server as unreachable, and the message came about 30 ms after the journey had
  stopped waiting. The server answered every other request of the same journey within 20 ms.
  Outside a test nothing intercepts requests, so people using the app are not affected.
- Evidence: diagnostic branch `qa/diag-lost-confirmation` (not for merge). Run 51812335444
  repeated the journey nine times per screen size with passive recording only and caught one
  failure with the request timeline above. Counting every journey that ran without extra
  queries to the page between its steps, 3 of 32 failed. Two earlier diagnostic runs
  (51804212250, 51808303083), which asked the page for its state between the tick and the save,
  did not fail in 72 attempts: those few milliseconds were enough to hide the race.
- Repair (`tooling/live-e2e/workflow.spec.mjs`): the route stays in place for the rest of the
  journey; it drops the answer of the first save only and lets every later request through
  (`route.fallback()`). Runs 51815445410 and 51815470856 with this change: 36 journeys, none
  failed.
- Second change in the same journey: it now reloads only after the save bar has gone, which is
  when the page has handled the answer and removed its saved copy of the request. A reload
  before that correctly shows the request on Sync as "Unconfirmed request", which is not what
  the journey is about. Against a small local server this happened in 12 of 200 runs before and
  in none of 120 after; it was not seen in CI (none of 10 rounds that reloaded at once in run
  51808303083).
- Not changed: QA-ORDER-01 uses the same single-use route. It still fails earlier for its own,
  older reason (one of the six stale cases); whoever repairs it should keep its route in place
  the same way.
- Checks on `29b5ba5` (25 Dec 2026): Candidate preflight 51821280453 and the pull-request
  quality workflow 51821284812 passed. The journey with both changes ran in the offline full
  regression 51821361749 (on `2363d54`, which contains this commit) and passed on both screen
  sizes.

## Saved checklist request always shown at session start — 25 December 2026 IST

- Found while looking for the intermittent live journey (previous section); not its cause.
- Defect: a checklist save is written to the device before it is sent and removed once its
  answer is handled. If the page closes in between, the next start of the same session looks
  the request up and shows it on Sync as "Unconfirmed request". Only the first load of the care
  circles did that look-up. When a newer load overtook it (the window gains focus while the
  page starts, another tab signals a change, the connection returns), or when the first load
  failed, the look-up was skipped: the page opened on Care overview, the request stayed on the
  device, and the next checklist save was refused with "Saved retry could not be prepared.
  Reload and review Sync before recording again." A reload could repeat the same thing.
- Fix (`src/main.tsx`): the look-up stays due (`retryLookupDue`) from the session start until a
  circle load has applied its result; signing out clears it. No API, contract or storage change.
- Tests: new `tooling/e2e/unconfirmed-request.spec.mjs` (mocked, four cases on each screen
  size): a confirmed save leaves nothing to review after a reload; a save with a lost answer is
  shown after a reload and "Retry same request" sends the same key and data once; it is still
  shown when the window gains focus while the page starts; it is still shown when the first
  load of the circles fails and Refresh succeeds. The last two fail on the code before the fix
  (checked locally, both sizes). No unit test: the change is in the page's session start, which
  has no separate rule module.
- Checks on `2363d54` (25 Dec 2026): Candidate preflight 51821349821 passed (401 unit tests);
  quality 51821354871 passed (156 mocked-browser tests on desktop and mobile, 8 of them new);
  offline full regression 51821361749: integration 13 passed and 1 skipped, business journeys
  44 of 44, mocked browser 312 of 312 in four engines (11.7 minutes of the stage's 15), live
  journeys pass on both screen sizes. It ends FAIL only on the six stale cases (QA-AUTH-WRITE
  for three account operations, QA-DB-01, QA-VIS-01, QA-ORDER-01).
- Not checked: a real phone or Safari on a device; the hosted site.
