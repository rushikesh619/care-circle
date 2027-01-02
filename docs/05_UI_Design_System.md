# CareCircle v2.2 — UI/UX design & interaction specification

**Baseline:** CareCircle v2.2 consolidated specification, 8 December 2026. Supersedes original documentation and v2.0/v2.1/v2.2 patch notes. Proposed engineering requirements, not production implementation evidence. REST and event wire version remain v2.0.0; no protocol change is introduced by this consolidation.

## Scope and decisions
Responsive web application, not a native mobile design. The consolidated PRD/FSD, permissions, API/event contracts and domain model remain authoritative. The v2.1 offline fixes are required behavior across all screens. The UI redesign is a presentation-only iteration; it introduces no new patient capabilities. Existing demo identity and connection controls remain explicit testing affordances. No production branding was supplied, so the visual palette and typography below are proposed defaults.

## Design tokens
- Canvas #F5F7FA; surface #FFFFFF; ink #172D35; secondary text #566773; border #DCE4E9.
- Primary teal #087B70; confirmed green; amber for pending synchronization; red accent reserved for emergency/error contexts. Text labels accompany status colors.
- System sans-serif with Inter if locally installed; 16px base (14px until UI/UX step 2), 28px page title (24px mobile), 22px section heading, 18px sub-heading, 12px secondary text. No external font dependencies.
- Since UI/UX step 2 the values above are named custom properties at the top of `app/src/styles.css` (`--color-*`, `--text-*`, `--space-*`, `--radius-*`, `--shadow-*`, `--ease`). New rules use the names; older rules still carry literal values and move over screen by screen. Buttons have hover and pressed states and a 150ms transition, switched off under `prefers-reduced-motion`. `.danger` marks actions that remove something or cannot be undone.
- Dark mode (UI/UX step 25): every colour in `styles.css` is now a token; the literal values left in older rules were moved onto tokens in the same step. A second set of values for the same names applies under `:root[data-theme='dark']` (see "Dark mode" below).
- Spacing increments 4/8/12/16/20/24/32px. Cards use 16px radius; input and button radius 9px. Visible keyboard focus outlines, labelled form controls, descriptive status labels, active navigation via aria-current. No formal accessibility certification.

## Screen patterns
| Screen | Layout and primary workflow |
|---|---|
| Overview | Headed "Today" (since UI/UX step 21): what needs attention, today's medicines with the next dose, the week's next handovers, SOS card with freshness and unknown data, links to Vault and Team. |
| Handovers | Assignment and execution badges, checklist and notes, permitted actions and existing completion modal. |
| Medications | Two views: Doses (the day, first) and Medicines (what is prescribed). Taken/Skipped pending overlay and review links remain intact. See "Medications (UI/UX step 6)". |
| Vault | Search authorized titles, archive filter, document cards, privacy status and allowed actions; offline and no-results states. |
| Team | Member initials, role, relationship and self label; cached team available offline with timestamp; management online only. |
| Timeline | Chronological entries grouped by day; notes added in a dialog; existing offline empty state. The audit panel was removed in UI/UX step 18 (the server still records). |
| Sync | Existing per-mutation queue and demo scenario controls; clear pending/rejected outcomes. |

## Responsive and interaction rules
At desktop widths use a sticky sidebar and patient selector, two-column overview and medication content. Below 1120px, content columns stack. Below 740px, navigation wraps, actions wrap, and cards adapt to available width. At 360px or less, stats and SOS fields stack. Existing modal forms, busy-state button disabling, validation messages and permission guards remain. The prototype still uses a synchronous in-memory snapshot; a production skeleton/loading state must be connected to actual API loading rather than simulated as a finished backend feature. No clinical advice, emergency dispatch, real notifications or binary uploads are implemented.

## Shared component and screen-state requirements
| Component | Normal | Loading / empty | Failure / restricted |
|---|---|---|---|
| Patient switcher | Patient name and current role; authorized list only | Load authorized list; no group state | Reject stale selection; hide inaccessible group |
| SOS card | Blood group, allergies, conditions and prioritized verified contacts | Unknown fields explicitly labeled | Offline freshness / lock policy; no fabricated medical values |
| Task card | Type, time, assignee, assignment/execution, checklist and allowed actions | Skeleton; no authorized tasks | Validation and conflict feedback; no unauthorized details |
| Dose card | Canonical status, schedule time, permitted CTAs | Skeleton; no doses for selected date | Pending overlay / conflict review / no duplicate CTA |
| Regimen card | Source, schedule type, prescribed instructions, revision | No recorded regimens | Stop/edit only for authorized roles, clear inactive label |
| Document card | Title/category/date, privacy label, allowed actions | No matching authorized records | Offline unavailable, upload validation/quarantine, no private metadata |
| Team row | Avatar initials, name, role, relationship, self label | Loading; no cached roster distinguished from empty | Cached read-only label or revoked-access state |
| Timeline row | Authorized event, actor and time | Three empty states (see UI/UX step 18) | Offline unavailable |
| Sync row | Pending/retry/confirmed/rejected status, review action | No pending actions | Conflict, storage error, revocation or needs-review |

## Core connected user flows
1. Onboard → choose patient → Overview → SOS or care module. Each page preserves the selected patient and independent role.
2. Handovers → task card/detail → accept/decline → checklist and notes → optional document → completion gate → authorized timeline.
3. Medications → dose card → Taken/Skipped dialog → online confirmed result or offline pending overlay → Sync review if necessary. Changes to a medicine are separate online actions.
4. Vault → search/filter → authorized record / upload workflow → visibility or archive action → timeline invalidation. Never expose restricted record metadata in placeholders.
5. Team → authorized roster → online invitation/management where permitted. Offline same cached roster with freshness, no management actions. Revocation clears the roster and patient context.

## Branding and accessibility
Product name **Ovi** with the **Care ring** mark (six teal arcs around one ink dot: the person cared for, surrounded by family, caregivers and later clinics), selected 19 December 2026. **Provisional** until the trademark check in India (classes 9, 42 and 44) is done. Wordmark always lower case "ovi", Inter Bold, tight letter-spacing; tagline "Care, coordinated." Colours: teal #087B70 (primary), ink #172D35, teal on dark #3FB3A6, mist #E3F1EF. At 24 px and below use the favicon geometry (thicker arcs, square ends). Source files and the full brand brief: `assets/brand/` (BRAND.md); served copies in `app/public/`. Loading states show the Care ring with its arcs turning around the still centre dot (`public/boot.css`, `src/Brand.tsx`); with reduced motion the ring stays still and the text alone says it is loading. Infrastructure names (repository, packages, `CARE_CIRCLE_*` variables, `X-CareCircle-QA-Run`, database and service names) keep the old name. Aim for WCAG 2.2 AA: keyboard-operable dialogs, focus return, accessible names, descriptive errors, live status announcements, no color-only meaning, comfortable touch targets and readable SOS data. These are production requirements; full assistive technology testing is pending.

## Verification and fidelity
Recorded v2.2 browser checks covered seven screens at 1440, 768, 390 and 320 px and the offline roster/pending-dose flows. Test-only mocked queue storage was used. See [06 QA](06_QA_Traceability_Verification.md). The existing UI is a local prototype; true asynchronous loading, authentication, native storage and backend integrations are not demonstrated by its visual design.

## Implementation increment (unverified)
The `app/src` React workspace uses the existing teal/navy tokens, responsive sidebar, SOS layout, tracker-first medication columns and roster. Both emblem assets and all three v2.2 screenshots were inspected; the final emblem remains unapproved and is not adopted. The staging UI disables unsupported screens/operations and does not use the prototype Engine or simulated identity switching. Full visual fidelity, accessible interaction, offline UX and seven-screen completion are pending browser verification.

### Identity UI increment
Added responsive login, register, test verification, manual authenticator enrollment and fictional group creation with consent checkbox. Existing fixture token entry is separate. Session restoration and refresh use server responses; no local token storage. Actual delivery, invitation redemption, recovery, error/accessibility and browser regression tests remain pending.

### Authenticator enrollment QR
Show a high-contrast black/white QR with a four-module quiet zone during pending enrollment, with scanning instructions and an expandable manual-key fallback. Render from the existing otpauth URI locally as SVG; remove it when enrollment completes or the screen unmounts. Already-confirmed MFA remains unchanged. Mobile scanning and accessibility checks are pending.

### Authenticator on the same device, password rule, wording by flow (UI/UX step 10)
- **Same device.** A phone or tablet cannot scan a code shown on its own screen. There the enrollment screen shows, above the QR code, one sentence saying so and an "Open in authenticator app" link made from the enrollment's `otpauth` address. A computer does not get the link: it has no authenticator app to open. Which is which is decided in `app/src/authenticator-setup-rules.mts` (`isHandheld`): Android, iPhone and iPad by name, and an iPad that asks for desktop sites by its touch screen. The address becomes a link only if it is a time-based one-time-password address (`authenticatorLink`); nothing else an answer might carry is ever followed.
- **Copy setup key.** A button under the QR code on every device copies the key; a line under it says that it was copied, or that copying is not available and the key can be typed from "Can't scan?". The key is never logged.
- **Password rule.** Wherever a password is chosen (Register, the new password after a reset, Change password in Settings) the rule "12 characters or more" is on screen, under the field or in its label, and tied to the field for screen readers. It is not shown where an existing password is repeated (Sign in, Verify). The limits live in `app/src/account-rules.mts` and a unit test holds them against the server's check.
- **Wording by flow.** Text that differs between the synthetic and the real flow lives in `app/src/app-mode.mts`, never in a component. Added in this step: the notices after registering and after asking for a reset, the registration message, and the invitation form's help and email label. A unit test refuses "test", "pilot", "operator" and "development" in any real-flow text.

The guided authenticator setup (two paths, step 13 of the second round) builds on these parts.

### Getting started list on Overview (UI/UX step 15)
- **Where and for whom** (`app/src/StartChecklist.tsx`, rules in `app/src/first-run-rules.mts`). The first card on Overview, above the day's cards, for the circle's administrator while online, until its four items are done. People who join a circle someone else is setting up are not given its to-do list.
- **An item** is a row: a round mark (a tick on teal when done), an imperative title, one line on what it gives the circle, and one button named for the action. A done item is muted, has no button and starts with a hidden "Done: ". Under 560px the button takes the row's full width.
- **Button names must not be a prefix of another button on the same page.** The contacts item says "Set up contacts" because the editor it opens has its own "Add contact".
- **Buttons lead to the place and open the form**: a screen that can be asked to open on its add form takes `startCreate` and reports back with `onStarted`, so a later visit opens nothing.
- **Progress** is said in words ("2 of 4 done") above the shared `.progress-bar`, which carries the same words as its name.
- **Folding, not dismissing.** "Hide the list" leaves one line with the title, the progress and "Show the list"; nothing a person hides is lost.
- **Ticks come from records already loaded**; no request is made for the list. Because the page loads open handovers and current medicines only, an item seen done is remembered on the device so it does not come back as "to do".
- **What the device keeps**: per person and circle, `{hidden, done[]}` with known item ids only, in local storage under `ovi.getting-started.v1:<user id>:<circle id>`. It is read strictly and is not cleared on sign-out, since it holds no care content and clearing it would unfold the list at every sign-in.

### Create a care circle: steps, three-way answers, consent (UI/UX step 14)
- **Progress and titles** (`app/src/CreateCircle.tsx`). The stepper shows Circle · Health · Consent. Under it each step has an `h2` title ("Circle and recipient", "Health details (optional)", "Consent") that starts with a hidden "Step 2 of 3 · " and takes focus when the step changes. No capital-letter label above the card's title.
- **One row of buttons** at the foot of every step: Back, then "Skip for now" on the optional step, then the primary button on the right ("Next", "Create care circle").
- **A step that cannot continue** says why in a `.form-problem` alert above the buttons and stays where it is. A message at the top of the screen is kept for what the server refuses.
- **Three-way answer** (`HealthList` in `app/src/Groups.tsx`, rules `listModes` and `listModeHint`). Where "not recorded", "none" and "these" are three different facts, they are three radio choices side by side (`.segmented.segmented-fit`), never a drop-down: "Not sure" · "None known" · "List them". The field's legend names the group; a line under the choices says what the chosen one will mean and is tied to each radio as its description. Used for allergies and conditions, in the wizard and in the profile editor.
- **Segmented controls** work in `.group-form` and in the sign-in style cards (`.login`). `.segmented-stack` puts sentence-long choices one under the other with the text from the left ("Who is giving consent?").
- **Consent notice.** A panel titled "What you are agreeing to": the notice one sentence a line (`noticeSentences`, which changes no word), then the version as a small line ("Notice version v1-draft") built from the terms the circle records. The notice text itself no longer starts with its version. Below the panel: who is giving consent, then the agreement tick. Final wording, a new version name and legal review remain a gate before real users.

### Authenticator setup: two paths (UI/UX step 13)
- **Words.** "Two-step sign-in", "a second step", "authenticator app", "setup key", "recovery codes". Never "MFA", "2FA", "TOTP" or "enrol" on screen; a unit test and a browser test check the setup for them.
- **Opening screen** (`app/src/AuthenticatorSetup.tsx`). Title "Add a second step to your sign-in", two sentences on what the app does and why it is asked for, then two option cards: "I already use an authenticator app" and "I’m new to this, show me how". Nothing is asked from the server here.
- **One screen for people who know it.** The key in every form (QR code, link that opens the app on a phone, copy, type) and the code field together, with "Confirm authenticator" and "Cancel setup". A link, "New to this? Show me how", leads to the guide. Replacing an authenticator uses this screen.
- **Four guided steps** with the stepper: Get an app · Add (product name) · Type the code · Save codes. One thing per screen, a primary button that names the next move ("I’ve installed it", "Next: type the code", "Confirm authenticator") and "Back". Step 1 links to the two apps' store pages: the device's own store on a phone, both on a computer, each in a new tab. Step 2 gives numbered instructions in the app's own terms.
- **Stepper** (`app/src/ui/Stepper.tsx`). A numbered dot and a short name per step joined by a line; done steps show a tick. It is a list named for what it tracks, the current step carries `aria-current="step"`, and each name starts with a hidden "Step 2 of 4:". It shows progress only; moving is done with the screen's buttons. Names stay under about 14 characters so four fit on a phone. Used next by the circle wizard (step 14).
- **When the key is issued** (`app/src/authenticator-setup-rules.mts`). Only a screen that shows the key asks for one, so the server's ten minutes do not run on the opening screen or while an app installs. Going back and forth keeps a key issued in the last five minutes, because it may already be in the person's app; from the code step the key is kept for as long as the server accepts it.
- **Refusals.** A wrong code: under the six boxes, which empty for the next code, with what to try (wait for the next code, check the phone's clock). A timed-out setup: above the form, with "Start again with a new key" and the reminder that the earlier key is dead. Too many attempts: above the form. Anything else stays a message with its reference.
- **Focus.** Each screen starts at its title, except the first one shown, so opening Settings does not move the page.
- **Recovery codes** (`app/src/RecoveryCodeList.tsx`). The reason first ("If you lose or change your phone, one of these codes gets you back in."). "Download as text file" is the one primary button, "Copy codes" and "Email me a copy" beside it; copying says that it worked. "I have saved them" sits apart under a rule, as an ordinary button.
- **Product name in sentences** comes from the wording key `productName`, so a rename touches `app-mode.mts` only.

### Get started: before the first care circle (UI/UX step 12)
- **One question, two ways in** (`app/src/GetStarted.tsx`). The heading is the question "How would you like to get started?"; one sentence under it says what a care circle is. No "WELCOME" label.
- **Option cards** (`app/src/ui/OptionCard.tsx`). A choice between a few ways forward is a column of large buttons, each with an icon in a soft circle, a title, one line of explanation and a chevron. The title is the button's accessible name and the explanation its description, so tests and screen readers use the title alone. At least 48px of icon and 16px padding, full width on every screen size. Use it for two to four choices that each open a different screen; use ordinary buttons for actions on the current screen.
- **Titles.** "I have an invitation" and "Start a new care circle". The second does not say "for someone I care for", because the person starting a circle may be the one receiving care.
- **Invitation code** (`RedeemInvite` in `app/src/Groups.tsx`, rules in `app/src/join-rules.mts`). A plain text field in a monospaced face: a code is typed or pasted once and has to be comparable with the message it came in, so it is not hidden. The field removes white space as it is typed or pasted, is not limited in length (a long paste is explained, not cut), and the line under it says how far along the code is or what is wrong with it. The main button is enabled only for a complete code. "Paste code" is a secondary button beside it; where the browser refuses the clipboard, a line says how to paste by hand.
- **Waiting for approval** (`WaitingForApproval`). A screen of its own, centred, with the Care ring loader, "Your request has been sent", who has to act, that the page opens the circle by itself, and what to do if nothing happens. Two links: "Check now" and "Use a different invitation". Nothing to fill in. It is shown again after a reload in the same tab (session storage holds the account's id only) and is left as soon as a circle arrives.
- **Back.** The join and create views start with the shared "Back to options" link (`.back-link` with the back arrow), not a full-width button.
- **Privacy and your data** stays under the first screen and the join and create views; it is not shown on the waiting screen.

### Account entry: signed-out layout, screens and fields (UI/UX step 11)
- **Layout** (`app/src/AuthLayout.tsx`, owner's choice 26 Dec 2026). From 900px wide: two panels. The left one is the brand panel on the brand's mist colour: logo, the Care ring drawn three times round the person in the middle, "Care, coordinated." and three short benefits. The right one holds the form. Below 900px: the logo and the tagline above the form; the drawing and the benefits are not shown. The synthetic flow keeps its warning banner above the form. The real flow says what Ovi is not in one quiet line under the form.
- **One screen at a time** (`app/src/identity-view-rules.mts`). Sign in, Two-step sign-in, Create your account, Verify your email, Reset your password, Confirm password reset. There is no tab row: Sign in links to "Create an account", "Forgot password?" and "Enter a verification code", and every other screen has a link back. When the screen changes, focus moves to its title.
- **Ask once.** A screen does not ask again for what the screen before it collected in the same visit. Verifying after registering shows the code field alone, with "Verifying name@example.com" and "Change email". The second step of sign-in shows "Signing in as …" and "Use a different account". After a reload nothing is held (a password is never stored), so the screen asks for it.
- **Fields** (`app/src/ui/Field.tsx`). Label, control, then a hint and a problem under it, both tied to the control for screen readers; a problem is announced when it appears and marks the control invalid.
- **Codes** (`app/src/ui/CodeField.tsx`). One input drawn as six boxes, so the phone's code suggestion, a paste ("123 456" and "123-456" are cleaned) and a screen reader treat it as one value. A recovery code keeps a plain field.
- **Where a refusal is shown.** One the person can act on goes on the card: under the code field when only the code can be wrong, above the form otherwise (wrong email or password, too many attempts, no connection, a refused registration). Anything else is a message with its reference, as on every other screen. The sign-in refusal never says which of email and password was wrong.
- **Links, not buttons, for secondary actions**, so each screen has one main button, as wide as the form.
- **Words.** "Your name" on Register (Settings keeps "Display name"). One notice after registering, on the screen where the code is typed.

`Stepper` and `OptionCard` from the plan are built in the steps that first use them (12 and 14).

### Group and team UI increment
Overview includes expandable group profile/emergency contact forms; Team includes member editing, promotion/removal/leave, invite creation, one-time copy/hide, invite history and approval requests. A separate Join care circle form is available before group creation and in the signed-in header. Account ID is the only applicant identifier in the current redemption DTO. Unsupported verified-contact and offline actions are not simulated. Browser/mobile/accessibility regression remains pending.

### Group UX feedback corrections
Sidebar closes join/create view when moving to another module with a selected group. Empty membership returns to onboarding. Confirmation modal requests MFA in place and retains form context. Floating viewport-fixed success, error and info toasts include dismiss controls and screen-reader status/alert semantics. Sensitive codes remain in current component memory; replacement is offered in the invitation row. Align consent checkbox using intrinsic fixed dimensions and top-aligned text. Device/browser accessibility and two-account regression pending.

### Public authentication layout
Unauthenticated and session-restoration views render only branding, the staging notice, authentication forms or loading status, and feedback. The workspace sidebar, recipient selector and signed-in controls are not mounted. After successful authentication, show the authenticated workspace or onboarding; on logout or invalidation, return to the public layout. Keep the layout responsive and retain accessible toast feedback. This is a UI boundary, not a substitute for server-side authorization.

### First-circle onboarding and SOS corrections
No sidebar/recipient selector until an authorized circle is selected; guide join/create and MFA only for creation, allow account security later. Login asks for TOTP only when required by server. Overview health fields include allergies and conditions with explicit unknown/none/list status. Contact confirmation badge says Test confirmed and timestamp. Team reveals code only in corresponding invitation row, creator only. Use existing transparent emblem in public/workspace branding and favicon (staging selection; final brand approval pending).

### Core workflow UI
Handovers list with execution filter, create/edit/assign/respond, checklist, notes and reasoned completion/cancellation/correction controls; caregiver access limited by server. Medications daily tracker and separate regimen editor, source, recorded schedule text, claims and corrections. Timeline with source-filtered entries, emergency coordination note and manager audit toggle. Reuse global toasts and Sync retry; sidebar Sync accessible while an uncertain write exists. Dates entered in device timezone; fixed-time slots use group timezone. Visual and accessibility verification pending.

Added Notifications workspace item with own authorized records, group label, date, state and mark-as-read. No simulated push delivery.

### Timeline and short-height navigation correction
(Superseded in part by UI/UX step 18: the Audit trail panel and the note form inside the card are gone; see "Timeline" below.) Use the prototype's separate Care timeline and Audit trail panels (manager-only audit). Extend activity rows to connected, category-marked cards with event title, source title, time, actor, summary and structured historical details; label partial historical records. Activity type filter, pagination and optional emergency-note form. Desktop sticky sidebar has a height-bounded independently scrolling nav with brand/footer retained, and extreme-height whole-sidebar overflow fallback. Wrapped mobile nav scrolls when needed. Verify keyboard focus, narrow heights and no regression in guest/onboarding layouts.

### Vault workflow UI
Search/category/archive filters, upload title/category/date/summary/provenance, optional linked handover and caregiver sharing, explicit synthetic attestation, progress/retry. Authorized download rather than unsafe inline preview. Role-aware sharing/archive/restore, uploaded-by labels, restore deadline and current-assignment evidence receipt; prerequisite/prescription selectors in task/regimen forms. Overview accessible-document count and timeline events. Visual/accessibility regression pending.

### Notification inbox (UI/UX step 1, REST 2.20.0)
The unread count is shown as a badge ("9+" past nine) and exposed to assistive technology as the control's description, so the control's name does not change. In step 1 the badge sat on the sidebar's Notifications item; since step 2 it sits on the header bell and the sidebar item is gone. Each entry names who did what and to which handover ("Asha assigned you “Cardiology appointment”"); a join request names the person ("Asha asked to join this care circle"); reminders, alerts and records with nobody to name keep their plain label with the handover's title on a second line. Unread entries carry a teal bar and a heavier heading as well as the state label. Updates on the same handover collapse into one entry with an "N earlier updates" disclosure. "Open handover" marks the entry (and its earlier updates) read and shows that handover above the Handovers list in a "From your notification" panel with "Show all handovers"; it switches care circle when the notification belongs to another one. Dose notifications open Medications and join requests open Team. "Mark all as read" appears while anything listed is unread. The existing State filter and sort are unchanged. A care recipient sees an "Updates about your care" card under Account security with the "Tell me about all updates" switch. The header bell and the wider visual redesign follow in step 2; keyboard and screen-reader checks on a device are pending.

### Workspace header and Settings (UI/UX step 2, no API change)
The five header buttons are replaced by a header that stays at the top of the screen: the care circle switcher, an SOS button, the notification bell and an account menu. The header is the first element of the workspace on every screen size; on phones it carries the Care ring mark and the sidebar brand is hidden.

- **Circle switcher** (`app/src/AppHeader.tsx`): a menu button named "Select care recipient: <name> · <role>". It lists the user's care circles as pick-one items with the open one checked, then "Create a care circle" and "Join with an invitation", which open as full views with a "Back to workspace" button. Offline it gives way to the text "<name> · Offline".
- **SOS**: always enabled while records are on screen, including while a save is running, a request is unconfirmed or the device is offline. Since UI/UX step 3 it opens the Emergency view (below); in step 2 it scrolled to the emergency card on Overview.
- **Bell** (`app/src/NotificationBell.tsx`): shows the unread count ("9+" past nine), exposed as the button's description. The count is the number of unread entries as the list draws them: unread updates on one handover are one entry and count once (since 31 Dec 2026; before, they were counted one by one and the badge could say more than the list showed). It opens a drawer with the ten latest notifications grouped per handover; opening an entry marks it read and goes to the record, as on the Notifications page. "Mark all as read" and "See all notifications" sit at the bottom. A failed load is explained inside the drawer with "Try again". The sidebar has no Notifications item (owner decision, 25 Dec): the full list with its filters opens from "See all notifications", and while that page is open the bell is highlighted.
- **Account menu**: the user's initials; shows the name and the role in the open circle, then Settings and Sign out.
- **Settings** (`app/src/Settings.tsx`): one page with four sections shown one at a time, Profile (since 31 Dec 2026 with the profile picture, below), Account security, Notification settings and Privacy and data. Choosing a section moves focus to its heading. "Sign out of all devices" lives in Account security. After a recovery-code sign-in Settings opens on Account security with the authenticator replacement started.
- **Shared components** (`app/src/ui/`): `Menu` (menu-button keyboard pattern: arrows, Home, End, Escape, click outside), `Dialog` (native `<dialog>`; `variant="drawer"` slides in from the right and rises from the bottom under 740px; closing returns focus to the control that opened it; while one is open the page behind does not scroll, `ui/scroll-lock.mts`, since 31 Dec 2026), `useConfirm()` (replaces `window.confirm`; Cancel has focus first and the confirming button names the action) and `Icon` (inline line icons, no dependency). Errors that belong to a dialog are shown inside it, because the page behind a modal is inert.
- Browser prompts replaced in this step: sign out of all devices, sign out with unsent offline dose actions, and generating a new set of recovery codes. The remaining `window.confirm` and `window.prompt` calls are replaced with the screens they belong to.
- Toast messages appear below the header so they never cover SOS, the bell or the account menu.

### Emergency view (UI/UX step 3, no API change)
The SOS button opens a full-screen view over whatever page is open (`app/src/EmergencyView.tsx`, a `Dialog` with `variant="fullscreen"`). The page behind is untouched, so a half-filled form is still there when the view is closed; Escape or Close returns focus to SOS. It reads the snapshot on the device, so it opens at once and works offline, where it says "Offline · last synced …".

Order, top to bottom:
1. The recipient's name and age, and when the details were last updated.
2. **Call for help**: "Call 112", then ambulance contacts, then the other contacts by saved priority. Every number of a contact has its own button, named "Call <name> on <number>". A saved 112 contact is not repeated under the 112 button. In the synthetic flow there are no call buttons at all; numbers are text and a line says calling is switched off.
3. **Critical health details**: blood group (large), allergies and conditions, one entry per line.
4. **Current medicines**: active regimens by name, with dose and instructions.
5. **Hospital and insurance**: the preferred hospital with a Directions link (Apple Maps on Apple devices, Google Maps elsewhere; `app/src/map-links.mts`), and insurance with "Copy policy number" and "Call TPA helpline".
6. Date of birth and gender.
7. What is missing: "N emergency details are missing: …" with "Add now" for an admin or family member who is online; it closes the view and opens the profile editor on Overview. Caregivers and recipients see the list without the button.
8. "Share emergency details", which asks first and then uses the device's share sheet, or copies the text where sharing is not available.

Rules: a value nobody recorded reads "Unknown" and is never filled in; "None known" is a recorded answer and is not counted as missing. Order, call links, the missing list and the shared text come from pure functions in `app/src/emergency-rules.mts`. Call buttons are at least 44px high and full width on phones. What each control sends outside the app is listed in `docs/04_Security_Offline_Operations.md`.

Wording changed with it: the real flow's contact help no longer says "these are not dial links" (they now are, in this view); the synthetic flow's still does.

### Emergency details on this device (UI/UX step 4, no API change)
The Emergency view now takes one set of details (`EmergencyDetails` in `app/src/emergency-card-rules.mts`) and a source, so the live records and the copy kept on the device are drawn by the same code. The source sets the line under the name: "Last updated …" (online), "Offline · last synced …" (offline, records still in the tab) or "Saved on this device · last synced …", which adds a note that anything changed since then is not shown.

- **Sign-in screen.** When the session could not be checked, or the server said it ran out (step 8: "Your session has ended, so you are not signed in. The emergency details last saved here still open. Sign in to see current records."), and the device holds saved details, a card titled "Emergency details saved on this device" sits above the sign-in form: one row per care circle with a red SOS button (named "SOS: emergency details for <name>"), the recipient's name and when it was last synced. The card says whether the server could not be reached. Closing the view returns focus to the SOS button. When the connection returns the session is restored without a reload.
- **Workspace, offline past 24 hours.** The page still reads "Workspace unavailable", with one more line: the saved emergency details still open from the SOS button, which stays enabled.
- **Settings → Privacy and data.** A card "Emergency details on this device" with one checkbox, "Keep emergency details on this device" (on by default). It lists what is kept, says that anyone holding the unlocked device can open the copy without signing in, lists when it is erased, and shows how many circles are saved now. Switching it off erases at once and says so in a status line.
- **Offline app shell.** No screen of its own: the app opens from the stored shell when there is no connection. What it stores, and what it never touches, is in `docs/04_Security_Offline_Operations.md`.

### Handovers (UI/UX step 5, no API change)
The Handovers screen moved out of `CareModules.tsx` into its own files: `Handovers.tsx` (the page: list, filters and the one open panel), `HandoverCard.tsx`, `HandoverDetails.tsx`, `HandoverForm.tsx`, `HandoverDialogs.tsx` and `LinkedDocuments.tsx`, with the rules in `handover-card-rules.mts`. What the care screens share (props, sending a write, paged lists) is in `care-common.tsx`. Every form sends the same request as before.

- **Card.** Type icon, title, when it is (date plus "in 2 hours" or "5 hours ago" within a week), status; the assignee with initials and the assignment status; a two-line description; the place with its maps link; note counts; the checklist with a progress bar. One main button: **Accept** for a handover waiting for me, **Complete** for one I accepted, **Assign** for an unassigned one (admin and family). **View details** is always there. Everything else is in the "More actions for <title>" menu, in this order: Add note, Reassign, Edit, Decline, Correct outcome, Cancel task. Who may do what is one pure function, `handoverActions`; the server still decides.
- **Checklist stays on the card.** It is the assignee's working surface, with the same local ticks and "Save checklist" bar as before. Complete is disabled while ticks are unsaved.
- **Details panel** (drawer): status, type, time, assignee, why it was reassigned, whether evidence is needed, description, place, the checklist read-only, the outcome, linked documents and the notes with their sort control. Nothing in it changes a record.
- **Create and edit panel** (drawer): Type as three radio buttons, Title, Description, the scheduled time, Assign to (create only); then two sections that open and close, "Place (optional)" and "Checklist and documents". Problems are named under their field and summarised at the top; nothing is sent while one remains. The form checks itself (`formErrors`) so all problems show at once, including a place detail without the place's name, which the API would silently drop.
- **Place picker** (`app/src/PlacePicker.tsx`, since 2 Jan 2027; shown where the care circle's `places` says search or the map is set up). "Place (optional)" starts with **Find on map** and a line saying what the pin is. The picker is a dialog over the form: one box, "Search for a place, or paste a map link" (typing lists up to five places after a short pause; a pasted link is read at once), **Use where I am now**, the map with a fixed pin that the person moves the map under (or taps a spot), a line saying whose pin it is ("Pin where Google Maps has the place" or "Pin placed by you") with **Remove pin**, then the place's name and address as ordinary fields, and **Use this place**. Every failure says what still works (search down: move the map; link unreadable: search by name; location refused: move the map). Nothing is saved until the form is saved. A status line announces searching, results and what was done to the pin; the suggestions are buttons in a list; the map frame has a title; closing the picker with a change asks first. Without the picker the form keeps its "Paste a maps link" field. A pasted link that names its place replaces the words of a suggestion chosen before it; words the person typed are never replaced. **The preferred hospital** in the care circle profile uses the same picker (since 2 Jan 2027, REST unchanged): under the hospital's name, **Find on map**, the pin's line with **Remove pin**, and a "Hospital address" field; a pin or address without the hospital's name is refused with a message, as the API would drop it. **Saved places** (since 2 Jan 2027, step 32; REST unchanged). The picker lists the circle's saved places first: all of them (up to five) before anything is typed, then those whose name or address holds every typed word, above Google's suggestions. Choosing one copies it in with its pin. Administrators and family members see a tick, "Save this place for the circle", once the place has a name that is not on the list yet; it starts off on a handover and on for the preferred hospital. With the tick set, "Use this place" first adds the place to the list; if that fails the picker stays open and says so. The list itself is the **Saved places** card on Overview, under the profile editor (for administrators and family members, where the picker is set up; it is the circle's list, so it is not in Settings, which is about the account): each place with its address and the pin's line, **Change** (the picker, with "Save place"; a saved place needs a name), **Remove** (asks first and says that planned handovers keep their place) and **Add a place**. **The Emergency view** shows the hospital's address under its name, and its Directions go to the pin when there is one, with or without a connection.
- **Dialogs**: Assign or Reassign (member list, reason when reassigning), Decline, Cancel and Add a note (one text box; a note also has its severity), Complete and Correct outcome (evidence with the upload inside the dialog, summary, reasons that apply). Buttons keep their names: "Confirm assignment", "Confirm decline", "Confirm completion" and so on.
- **Rules for every panel and dialog.** It closes only when the server confirmed the action. A refusal is shown inside it (`errors` on `Dialog`, routed by `ui/error-sink.mts`), because the page's own messages are under the backdrop; what was typed stays. Closing one that holds input asks "Discard changes?" (`ui/use-discard-guard.tsx`). The open panel belongs to the page and is keyed by the handover's id, so a refresh of the list, even a reassignment, does not lose what was typed; the action goes out against the handover's latest version. After a save, focus returns to the control that opened the dialog even though that control was disabled during the save (`ui/restore-focus.ts`).
- **Maps.** A place opens the link someone pasted exactly as pasted ("Open map"); without one it opens directions to the place's name and address in Apple Maps on Apple devices and Google Maps elsewhere ("Directions"). The field is labelled "Paste a maps link (optional)". `placeLink` in `map-links.mts`.
- **List states.** Grey placeholder cards on first load; on a filter change the cards stay, dimmed, until the new ones arrive; an empty list says whether nothing exists (with "Create the first handover" for admins and family), nothing matches the filters (with "Show all handovers"), or loading failed.
- **Filters** are inline on wide screens. On phones (740px and below) a "Filters" button shows how many are on and opens them in a sheet (since step 20, part 2; see "Filters on a phone").
- Status names read "Not started", "Pending acceptance" instead of the raw upper-case codes.
- New shared pieces in `src/ui/`: `EmptyState`, `SkeletonCards`, `useDiscardGuard`, `restoreFocus`, the error sink, and seven icons.

### Medications (UI/UX step 6, no API change)
The Medications screen moved out of `CareModules.tsx` into its own files: `Medications.tsx` (the page with its two views, the one open dialog or panel, and the offline tracker), `DoseCard.tsx`, `DoseDialogs.tsx`, `MedicineCard.tsx`, `MedicineForm.tsx` and `MedicineDialogs.tsx`, with the rules in `medication-rules.mts`. Every form sends the request the old inline form or browser pop-up sent.

- **Two views**, chosen with "Doses" and "Medicines" at the top of the page (a navigation region named "Medication views"). Doses opens first.
- **The day.** A header names the day ("Today", "Yesterday", "Tomorrow" or the date) with the full date and the circle's time zone, and has Previous day, Today, Next day and a date field. Under it a progress bar and a line such as "2 of 5 taken · 1 skipped · 1 missed · 1 as needed". The count covers scheduled doses that were not cancelled; as-needed doses are named separately. No progress line is shown for a filtered list or one with more to load, because it would not be the whole day.
- **Planned doses** (27 Dec 2026). Doses are created a week ahead. A later day shows what the medicines' schedules give, labelled "Planned", with no buttons and no progress line. A status filter leaves them out.
- **Parts of the day.** Doses are listed in time order under Early hours (midnight to 5 AM), Morning (to noon), Afternoon (to 5 PM), Evening (to 9 PM) and Night; a part with no dose is not shown. An as-needed dose sits where it was taken and is labelled "As needed". Every time on the screen is on the circle's clock, not the device's.
- **Dose card.** Time, medicine, dose, instructions and one status: Upcoming, Due now, Taken, Skipped, Missed or Cancelled, each in its own colour and always as a word. The earliest dose nobody has recorded is marked "Next dose to give" (today only). A recorded dose says "Taken at 8:05 AM · name"; a skip shows its reason; a late entry shows why it was late.
- **Missed** keeps its meaning in words on the card: "Not marked as taken or skipped in time. This is not proof that the dose was not given."
- **Recording a dose.** Taken or Skipped opens one dialog in place of the chain of browser pop-ups. It names the dose and shows, set apart, "Record only an action that already happened. This does not confirm whether another person administered a dose." It asks for a reason only for a skip, a reason for the late entry only for a dose already marked missed, and a tick box only when another member said they would give the dose. Nothing is recorded until "Confirm taken" or "Confirm skipped" is pressed, so the reminder still stands between the person and the record. The owner agreed to the reminder being inside the dialog on 26 Dec 2026. The same dialog is used offline, where it saves the action on the device.
- **Who will give it.** "I'll give this" tells the others for five minutes (the server's claim, unchanged); the card then reads "You said you will give this · until 9:05 AM" with "I can't after all", or for others "name will give this · until …". It is coordination only and does not record a dose.
- **Corrections** (admins and family members): "Correct record" opens a dialog with what happened, when, the skip reason if skipped and the reason for the correction.
- **Medicines.** Cards with the name, dose, the schedule (set times as chips, "Every 8 hours", or "As needed · recorded gap between doses: 6 hours"), instructions, who prescribed it and the revision. A stopped medicine is labelled Stopped and shaded, and has no actions. The list shows active medicines unless the Status filter is changed.
- **Add and edit panel** (drawer): "The medicine" (name, dose, instructions, prescribed by, linked prescription) then "When it is taken". The schedule is one of At set times, Every few hours or As needed. Set times are chosen, not typed: Morning 8:00 AM, Afternoon 2:00 PM and Night 9:00 PM are one press each and can be taken off again; "Another time" adds any time from hour, minutes and AM or PM. A new medicine starts now unless another start is chosen. Problems are named under their fields.
- **Stopping and as-needed doses.** Stopping asks for the reason in a dialog. "Record a dose taken" on an as-needed medicine opens a dialog with "Record only a dose that has already been taken. This is not permission to give another dose." and a tick box about the recorded gap; without the tick nothing is sent.
- **Rules for every panel and dialog** are those of the Handovers step: closes only when the server confirmed, a refusal is shown inside it with the input kept, closing with input asks first, and a refresh of the lists does not discard a half-filled form. After a confirmed action that card waits for its refreshed copy before offering another action.
- **List states.** Grey placeholders on first load; the cards stay, dimmed, while another day or filter loads; an empty day, an empty filtered list and a failed load each say which it is. From an empty day an admin or family member can add a medicine.
- **Filters** for doses (status and medicine) sit behind a "Filters" button on every screen size, which shows how many are on. A wide screen unfolds them under the button; a phone opens them in a sheet (since step 20, part 2; see "Filters on a phone"). The day is always in time order, so there is no sort choice (`sort={false}` on `ListControls`).
- **Wording.** "Medicine" replaces "regimen" on this screen and in the timeline ("Medicine added", "Medicine updated", "Medicine stopped"); "As needed" replaces "PRN"; "Dose", "Instructions" and "Prescribed by" replace the "Recorded …" labels.
- **Offline.** The offline tracker uses the same cards and parts of the day, shows "Last confirmed: …" in place of a live status, and offers Taken and Skipped only.
- New shared pieces: `ui/FormDialog.tsx` (the frame of every small form dialog; the handover dialogs now use it too) and `useSettling` in `care-common.tsx` (moved from `Handovers.tsx`).

### Vault (UI/UX step 7, no API change)
The Vault screen is `Vault.tsx` (the page: list, filters and the one open dialog or panel), `DocumentCard.tsx`, `VaultUpload.tsx` (the upload form, on its own inside a handover's completion dialog and in a side panel here), `DocumentPreview.tsx` and `document-download.ts`, with the rules in `document-rules.mts`. Every action sends the request it sent before.

- **List.** Documents sit under the month they were added ("Added in December 2026"), in the order the server gives them (newest or oldest added first). A card shows a file-type icon, the title, then category · document date · type · size ("Lab report · 8 Dec 2026 · PDF · 640 KB"; whole kilobytes below a megabyte, one decimal above), who can open it as a word with an icon (Private to family and recipient, Shared with caregivers, Archived), who uploaded it and when, and the summary if there is one. There are no thumbnails: every read of a document's content is audited, so the list does not fetch any.
- **Actions.** One main button: "Preview image" for PNG and JPEG, "Preview PDF" for PDF (since 26 Dec 2026), "Download" for WebP, "Restore" for an archived document. The rest (Download, Share with caregivers or Stop sharing with caregivers, Archive) are in a "More actions" menu. Caregivers get no sharing or archive actions; a family member gets them for documents they uploaded.
- **Finding a document.** Category chips across the top (All, Prescriptions, Lab reports, Discharge summaries, Scans, Insurance, Other); "Search title" follows what is typed after a short pause, with no Search button; Sort by; "Archived records" for admins and family members. On a phone only the search is on the page; the chips, the order and "Archived records" open in a sheet (since step 20, part 2; see "Filters on a phone").
- **Preview** opens in a dialog over the page, not inside the list, with Download and "Close preview". It follows the rules in `docs/04` ("Bounded raster preview" and "PDF preview"); WebP stays download-only.
- **PDF preview** (owner decision 26 Dec 2026; `PdfPages.tsx`, `pdf-engine.ts`, rules in `pdf-rules.mts`). The pages are shown as pictures, one at a time, with "Previous" and "Next" and "Page 2 of 5" when there is more than one page; the page turner stays in view while a long page scrolls. A note under the page says that links and form fields do not work in the preview and that Download gives the file for selecting text, zooming or a screen reader. A password-locked PDF, a file that is not a readable PDF and any other failure each say what happened and leave Download. The viewer (pdf.js) is loaded only when a PDF is first previewed, so it adds nothing to the app's start; `vite.config.ts` copies the fonts, character maps and image decoders it asks for by name into `dist/assets/pdfjs-<version>/`. The linked documents of a handover offer "Preview PDF" the same way.
- **Download** saves the file under the document's title with the extension of its type ("Blood test report.pdf"), without characters a file name cannot hold; before, every file was called `carecircle-document`.
- **Sharing and archiving ask first.** Sharing says who gains access by name ("The caregivers now are …; anyone who joins as a caregiver later will be able to open it too"); stopping says that copies already downloaded stay where they are; archiving says nobody can open the document and that it can be restored for 30 days.
- **Upload panel** (drawer). A drop zone with two named buttons: "Choose a file" (it reads "Choose another file" once one is chosen) and, where the main pointer is a finger, "Take a photo", which opens the camera. The browser's own file control always reads "Choose file" whatever it is for, so it is kept off screen and the buttons open it (fix of 26 Dec 2026). "Or drop a file here." is shown where there is a mouse. The file is checked the moment it is chosen: a type that cannot be stored, an empty file or one over 15 MB is refused with the reason, and nothing is sent. A good file suggests the title from its name; a typed title is never replaced. Then Title, Category as chips, Document date, Linked handover (required for a caregiver), Share with caregivers (admins and family), "More details (optional)" with the summary and its source, and the confirmation tick. Problems are named under their fields.
- **Upload steps.** Preparing, Uploading, Checking and Saved are shown as four steps with the current one marked, next to the status line. If a step fails the panel stays, the fields are locked to that upload, and "Retry same upload" sends the same requests again (same idempotency keys); "Start over" asks first.
- **After an upload** the page's own message confirms it and the new document is set apart in the list. The old receipt, which told people to copy an ID into a form that has no such field, is gone. A caregiver whose evidence is private is told that it was saved and attached to the handover but does not appear in the list.
- **Where uploads are not available** the panel says "Documents cannot be uploaded on this site right now." instead of naming storage services.
- **List states.** Grey placeholders on first load; the cards stay, dimmed, while another filter loads; an empty vault invites the first upload (or tells a caregiver what will appear); an empty search and a failed load each say which it is.
- Sizes and limits read "MB" and "KB" instead of "MiB"; the linked documents of a handover use the same wording.
- New shared pieces: `SearchField` exported from `ListControls.tsx`; icons `file`, `image`, `lock`, `people`, `upload`.

### Error references and the crash screen (UI/UX step 9)

- **Reference on an error message.** When an error message follows a server failure (a 5xx
  answer), a small line under it reads "Reference 6F9619FF": the first eight characters of the
  failed request's id. It is a separate line, so the message text itself is unchanged. Refusals
  (4xx) show no reference; their message already says what to do.
- **Crash screen** (`app/src/ui/ErrorBoundary.tsx`). If drawing the app fails, the page shows
  "Something went wrong", "Nothing you saved is lost. Reload to carry on." and a "Reload Ovi"
  button, and, once the problem has been reported, "If this keeps happening, quote reference …".
  It uses no other part of the app, so it works when the rest does not.

### Questions asked from inside another view (fix of 26 Dec 2026)

A question ("Share emergency details?", "Discard changes?", "Archive this document?") is drawn at
the end of the page, not inside the drawer or full-screen view that asked it
(`ConfirmDialog` in `app/src/ui/Dialog.tsx`). Drawn inside, it picked up that view's own rules:
on the Emergency view it lost its side padding, its heading turned red capitals and its button
ran past the edge on a phone. As a modal dialog it still opens on top of the view that asked.

### Date fields: what each one accepts (26 Dec 2026, no API change)

Every date field follows one of three rules (`app/src/date-limits.mts`). The calendar offers only
the allowed days (`min` and `max` on the field), and a typed value that breaks the rule is
refused in words when the form is saved. Every rule also keeps the year between 1900 and ten
years ahead, so a slip such as 0026 or 20226 is caught.

| Field | Where | Rule | Why |
| ----- | ----- | ---- | --- |
| Scheduled time | New and Edit handover | Today and later; the time must not have passed | A handover is a plan. On Edit, a time that was not changed is left alone, so a handover under way can still be corrected |
| When it actually happened | Correct dose record | Today and earlier; the time must have passed | It already happened. The server also refuses a time before the dose existed |
| Start | New and Edit medicine | Any day | A medicine may have been started years ago or may start next month |
| End (optional) | New and Edit medicine | Today and later, and after the start | An end is a plan; a medicine is ended now with "Stop medicine". An unchanged end is left alone |
| Document date | Upload document | Today and earlier | A document cannot be dated after today (in the care circle's time zone) |
| Date of birth | Care recipient, own profile | Past only, within 120 years | Unchanged (`sos-rules.mts`) |
| From, To | Timeline filters | Today and earlier; From on or before To | Nothing in a history is dated after today; each end limits the other's calendar |
| Date | Medications, Doses view | Any day | Past days are reviewed and coming days are planned |

A filter is applied as it is typed and never refuses a value: its limits shape the calendar only,
so typing a year digit by digit is not interrupted.

The date and time picker (`DateTime12`) puts the date on a row of its own with the hour, minutes
and AM/PM under it, on every screen size. In one row of four the date box was too narrow in a
side panel and the year was cut off ("dd-mm-yyy"). A date field is never narrower than 10.5rem.

### Team (UI/UX step 16, part 2; no API change)

One page, in this order: **Care team**, then for an administrator **Join requests** and
**Invitations**. Nothing is edited in the list: every form opens in a dialog, and anything that
takes access away asks first. Code: `app/src/Team.tsx` (page), `MemberCard.tsx`, `InviteCard.tsx`,
`JoinRequestCard.tsx`, `InviteDialog.tsx`, `MemberRoleDialog.tsx`; rules in `team-rules.mts`.

| Part | What it shows | Actions |
| ---- | ------------- | ------- |
| Member row | Initial in a circle tinted by role, name, a "You" chip, role pill, relationship | Menu for an administrator on anyone else: Change role, Make administrator (family member only), Remove from circle |
| Join request row | Name, email address, status pill. The heading carries the number waiting | Approve (one press), Reject (asks first). Chips: Waiting / All. Refresh |
| Invitation row | The invited address in full, or "Code to share"; role; status pill; "Joins without approval" or "You approve each request"; a meter for a code several people use; "Expires in 2 days", amber in the last 24 hours | Share code; menu: Replace code, Revoke (both ask first), Save the original code for an old invitation. Chips: Open / All |
| Page menu | | Leave care circle (asks first) |

- **Order.** Members are sorted administrators, family, caregivers, care recipient, then by name.
  A search field appears from nine members. Join requests come before invitations because a
  waiting person is the administrator's next thing to do.
- **Invite dialog, step 1.** Who (role, each with one line on what it can do; a relationship
  where the role has one), then how: "Share a code or link" (first choice; one person or several,
  2 to 10) or "Invite by email" (one address per line or separated by commas). A problem with the
  addresses or the number is shown at its field.
- **Invite dialog, step 2.** For a code: the link, the code, Copy link, Copy code and, where the
  device has a share sheet, Share. Since step 23 also a QR code of the link (200 px, "Someone
  next to you can scan this with their phone camera.") with **Save as image** (owner decision,
  27 December 2026), which saves `care-circle-invitation.png`: the code at 8 pixels per module
  or more, with "Scan to join the care circle on Ovi" and "Each request is approved by the care
  circle's administrator." under it. "Share code" on an open code to share shows the same; an
  invitation by email shows no QR code (`app/src/InviteQr.tsx`, rules in `invite-qr.mts`). For email: every address with what became of its email
  ("Email sent", or "Not sent: …" with Copy link), and one summary line.
- **One care recipient.** The role is offered in the invite and role dialogs only while the
  place is open; otherwise one line says why (a member holds it, an invitation for it is open,
  or the creator made the circle for themselves). The server decides; its refusal is shown in
  the dialog.
- **Messages.** A change that went through is said once, naming the person ("Asha is now an
  administrator."); the page's generic "Changes saved successfully." is not shown for team
  changes. A refusal is said in words (`teamProblem`), inside the dialog when one is open.
- **A lost answer.** A banner at the top says the last change was not confirmed and offers "Try
  again", which sends the same request with the same key. Nothing else can be started until then.
- **Loading and empty.** Placeholders on first load; lists dim while they are read again;
  separate messages for "no one is waiting", "no open invitations", a list that failed to load,
  and a circle of one ("It’s just you so far" with an Invite button).
- **Statuses.** Always a word in a pill: Open, Waiting to join, Joined, Used up, Expired, Revoked;
  Waiting for you, Approved, Rejected.
- **Offline.** The read-only team uses the same member rows, with no menus.

**Invitation links.** `/#invite=<code>` opens the app with the code. Signed out, a notice above
the form says an invitation is waiting; after sign-in or registration the join screen shows one
button, "Join circle", and no code field. Signed in with a circle open, the link goes to the same
screen. "Enter a different code" sets the link aside. A person invited by email joins at once; a
shared code sends a join request and shows the waiting screen. **Joining at once opens the circle
that was joined**, on Overview, also when another of the person's circles was open (owner
decision, 27 December 2026; before, the person stayed on the join form in the old circle).

### Sync as a header chip and drawer (UI/UX step 17, no API change)

Sync is no longer a page in the left menu (owner decision, 26 December 2026). It is a chip in the
header, beside SOS, that opens a drawer. Code: `app/src/SyncStatus.tsx` (`SyncChip`, `SyncDrawer`);
rules and wording in `app/src/sync-rules.mts`.

| Chip | When | Icon |
| ---- | ---- | ---- |
| Saved | Online, nothing waiting, nothing held | Tick |
| Offline, or "Offline · 2 waiting" | No connection | Cloud with a stroke |
| "2 waiting" | Dose actions recorded offline are waiting to be sent | Clock |
| Needs you | A change was not confirmed or was refused, or an offline dose action was refused | Warning triangle |

- Always an icon and words; the control's name for a screen reader is "Sync: " plus those words.
  On a phone the header has no room for the words beside the recipient's name, so the chip is the
  icon alone there (a different icon and tint per state); the drawer says it in words.
- The chip stays usable when the menus are locked (offline, saving, a change held).
- **The drawer** opens with one sentence on where things stand, then, as they apply:
  - *One change was not confirmed.* The change is named from the record it belongs to ("Checklist
    of the handover “Cardiology appointment”"), never by its request. "Try again" sends the same
    change with the same key; "Discard this change" asks first and says that it does not undo
    what the server may have saved. A change the server refused offers only Discard.
  - *Dose actions recorded offline.* Each is named ("Metformin: Taken"), with "Waiting to send" or
    "Needs you", when it was recorded, and for a refused one the reason and the current record.
    "Send now" when online. Discard asks first.
  - When the records on screen were last read ("Last updated …"; offline: "Last copy from the
    server: …"), and "Check for updates". This replaces the "Last confirmed snapshot" line that
    stood under every page title.
- **It opens by itself** when a change could not be confirmed or was refused, also after a reload
  that finds such a change saved on the device.
- **The page is paused meanwhile.** Where the page was, a card says one change was not confirmed
  and offers "Open Sync"; the page itself (and any form or dialog on it) is not drawn until the
  change is settled, so the same thing cannot be sent a second time. The menu stays locked, as
  before. When it is settled the person is back on the page they were on. Before, the app moved
  them to the Sync page for the same reason.
- Three browser pop-ups are gone: discarding an offline action and discarding a held change ask
  in the app's own dialog.
- The read-only offline view covers Overview, Medications and Team; the chip and drawer work
  offline too, so "Review in Sync" on a dose card opens the drawer.

Wording replaced: "Unconfirmed request" → "One change was not confirmed"; "Retry same request" →
"Try again"; "Discard local request" → "Discard this change"; "Retry uses the original idempotency
key and original data" → "the same change is sent, so nothing is done twice"; "Review the
authoritative record" → "check the record"; "Offline dose actions" → "Dose actions recorded
offline"; "No unconfirmed request in this session." → "Everything is saved.".

### Timeline (UI/UX step 18, no API change)

One card, "Care timeline": what has happened for the recipient, newest first. Code:
`app/src/Timeline.tsx` (`CareTimeline`, `TimelineCard`, `TimelineIcon`); rules and wording in
`app/src/timeline-rules.mts`.

- **Day groups.** Entries are grouped by day on the care circle's clock. Headings: "Today",
  "Yesterday", then the date in full ("Wednesday, 23 December 2026"); an entry with no usable date
  goes under "Earlier". The heading stays in view under the header while its entries scroll.
- **A card** shows, in this order: the kind of entry (small label), the title (the record's own
  title when the server sends one), "Recorded by" and a name, the summary in a tinted box with its
  own label ("Outcome summary", "Recorded instructions", "Note"), then any recorded details.
  - The time is the time alone, because the day is in the heading; an entry from today also says
    how long ago ("9:10 am · 36 minutes ago"). The full date and time is the time's tooltip.
  - "Recorded by" is left out when the server names nobody; a member who has left shows as
    "A member".
  - A note has no title line: its text is the content.
  - "Some original event details were not recorded." stays for an entry with partial history.

| Kind of entry | Icon | Tint |
| ------------- | ---- | ---- |
| Handover (completed, outcome corrected) | Page with a tick | Green (brand) |
| Medicine (added, updated, stopped) | Pill | Blue |
| People (member joined, member removed) and the care circle being created | Person; a clock for the circle | Purple |
| Document (uploaded) | Page with lines | Amber |
| Note | Speech bubble | Red |

- **Add a note** is a button in the card's heading for admins and family members (the server's
  rule, unchanged; a caregiver and the care receiver do not see it). It opens the dialog "Add a
  note to the timeline": one field, "Note", up to 2,000 characters, with the line that Ovi does
  not call emergency services. The dialog asks before unsaved text is thrown away, closes once
  the server has the note, and returns focus to the button. The form that opened inside the card
  ("Add emergency note" / "Close note") is gone.
- **Filters**: Sort by, Activity type, From, To (From and To: today and earlier, From on or
  before To). From 741 px wide they are always on the page. On a phone they are behind a
  "Filters" button that counts the filters in use ("Filters (2)") and opens them in a sheet
  (since step 20, part 2; see "Filters on a phone").
- **Loading.** The first load shows placeholders ("Loading the care timeline…"). When a filter or
  the order changes, the entries on screen stay, dimmed and marked busy, until the new ones come.
- **Empty states** (one at a time, each with a drawing (since UI/UX step 24), a sentence and one action):

| When | Title | Action |
| ---- | ----- | ------ |
| The list could not be loaded | "The timeline could not be loaded." | Try again |
| Filters are in use and nothing matches | "Nothing matches these filters." | Show everything |
| Nothing has been recorded yet | "Nothing has happened yet." | "Add the first note" (admins and family members) |

- "Load more" and "Refresh" stay under the list; they are not drawn under an empty state that has
  nothing more to load.
- **The Audit trail card is removed** (owner decision, 26 December 2026). The server records
  every change as before and `GET /groups/{groupId}/audit-logs` stays in the contract for
  operators and a later export; the app no longer requests it.

Wording replaced: "Emergency coordination note" → "Coordination note" (the label of an entry and
of the activity type); the button "Add emergency note" → "Add a note"; "Review care history and
activity for …" → "What has happened for …, newest first."; one line for an empty list → the
three empty states above.

Activity type stays a drop-down list (owner decision, 27 December 2026). The audit suggested
chips; a row of chips for the ten kinds was built and shown to the owner, who found it too
crowded, and it was taken out again.

**Entries open their record** (UI/UX step 22; no API change; rule `entryTarget` in
`timeline-rules.mts`). Each entry has one button, named with its entry for screen readers
("Open handover: Cardiology appointment"):

| Entry | Button | Where it leads |
| ----- | ------ | -------------- |
| Handover completed, outcome corrected | Open handover | Handovers, with that handover first |
| Medicine added, updated, stopped | Open medicine | Medications on its Medicines view, with that medicine first |
| Document uploaded | Open document | The Vault, with that document's card first |
| Member joined, member removed | Open Team | Team |
| Coordination note, care circle created | none | The entry is the record |

- The record is shown on its own in a panel headed "Opened from a link", above the page's list
  and whatever the list's filters are (a stopped medicine or an older document is found too).
  "Show all …" puts the panel away. The hook is shared: `useFocusedRecord` in `care-common.tsx`.
- **A document opens as its card, not as its preview** (owner decision, 27 December 2026):
  opening a preview is a recorded read of the document, so it stays one deliberate press.
- The record has an address of its own, so the browser's Back returns to the Timeline.
- The server lists an entry only while the person may read what it is about, so a button does
  not normally lead to a refusal. If the record has gone in the meantime, the page says "That
  medicine is no longer available to you." (or handover, or document), shows its list, and the
  record's address is not kept in the history.

### Page addresses (UI/UX step 19, no API change)

Every page of the signed-in app has an address in the part of the URL after "#". Rules:
`app/src/route-rules.mts`; the browser side: `app/src/use-page-address.ts`. What is on screen
stays the single source: the app writes the address of the page it shows, and turns a move in
the browser's history, or an address typed or followed from a link, into "show that page".

| Address | Shows |
| ------- | ----- |
| `#/c/<circle id>/overview` (also `handovers`, `medications`, `vault`, `timeline`, `team`, `notifications`) | That page of that care circle |
| `#/c/<circle id>/handovers/<handover id>` | Handovers with that handover first, in a panel headed "Opened from a link" |
| `#/c/<circle id>/medications/<medicine id>` (since step 22) | Medications on its Medicines view, with that medicine first in the same kind of panel |
| `#/c/<circle id>/vault/<document id>` (since step 22) | The Vault with that document's card first; its content is not read |
| `#/settings/profile` (also `security`, `notifications`, `privacy`) | That section of Settings |
| `#/create`, `#/join` | "Create a care circle" and "Join a care circle", opened from the circle switcher |

- **Reload** comes back to the page that was open. Before, it always went to Overview.
- **Back and Forward** move between the pages visited, care circles included. Before, Back
  left the app.
- **A link** opens its page. Signed out, the address is left as it is; after sign-in the link's
  care circle is opened directly (the first circle's records are not fetched on the way).
- **Tab title**: the page, then the product ("Handovers · Ovi"); "Settings", "Create a care
  circle", "Join a care circle" for those views. Never a person's or a circle's name.
- **Focus**: a page reached through the browser (Back, Forward, a link) starts at the top with
  focus on its title, so the change is announced. A page chosen from the menu keeps focus on the
  menu, as before.
- **Back with something open**: an open dialog, side panel or the Emergency view takes Back as
  "close", exactly like Escape: a form with typed text asks "Discard changes?" first. The page
  stays and the history is left whole, so the next Back goes to the page before.
- **Back while the page is locked**: while a save is running, or a change is waiting in Sync
  (the paused page), Back, Forward and links do not leave the page; the address is put back.
- **An address that cannot be shown**:

| Address | What happens |
| ------- | ------------ |
| Names nothing (mistyped, an old form) | Ignored; the page stays and the entry is not kept in the history |
| A care circle this account is not in | "That care circle is not available to this account."; the page stays |
| A handover that cannot be read | "That handover is no longer available to you."; the list is shown and the address is not kept in the history |
| Settings, create or join while offline | Ignored; the page stays |

- **After a sign-out the next sign-in starts on Overview** (owner decision, 27 December 2026),
  whichever way the session ended (signed out, withdrawn, run out) and whatever page was open:
  the page's address leaves the address bar with the session. A reload while still signed in
  comes back to the open page as above. A link that the person opened while signed out is not
  the page of an earlier session, and is kept through sign-in.
- **Getting started and the signed-out screens have no address**; the address bar is left alone
  there, which is also what keeps an invitation link's handling unchanged.

Not part of an address (after a reload these start as usual): the Doses / Medicines view and its
day, filters and sort orders, an open document or PDF preview (every read of a document's content
is recorded, so a reload must not repeat it), the handover details panel, the page behind
Settings (Overview after a reload).

**Links in the notification email** (owner decision, 27 December 2026). The email that people
who switched email notifications on receive gives every line its own link, written by the server
with these addresses (`app/server/notification-links.mts`):

| The email line is about | Link | Opens |
| ----------------------- | ---- | ----- |
| A handover (assigned, accepted, note, reminder, overdue …) | "Open this handover" | That handover on its own, on Handovers |
| A dose (reminder, unconfirmed at deadline) | "Open Medications" | Medications of that care circle |
| A request to join | "Open Team" | Team of that care circle |
| The whole email | "See all notifications" | The Notifications page |

Signed out, the person signs in first and then lands on that page. No email is sent about a
document, so there is no Vault link. The invitation email's link is an invitation link and is
unchanged. Timeline entries that open their record are step 22, which uses these addresses.

### Workspace menu: icons, counts, bottom bar on phones (UI/UX step 20, part 1; no API change)

Code: `app/src/WorkspaceNav.tsx`; rules in `app/src/nav-rules.mts`. One landmark, "Care
workspace", on every screen size.

| Page | Icon | On a phone |
| ---- | ---- | ---------- |
| Overview | House | On the bar |
| Handovers | Clipboard | On the bar |
| Medications | Pill | On the bar |
| Vault | Page | On the bar |
| Timeline | Clock | Behind "More" |
| Team | People | Behind "More" |

- **Wide screen** (from 741 px): the list in the sidebar, icon then name, as before with icons.
- **Phone**: a bar fixed to the bottom of the screen with five places: Overview, Handovers,
  Medications, Vault and "More" (icon above name, each at least 44 px). The page ends above the
  bar, also on phones with a home indicator. Before, the menu was two rows of buttons above every
  page.
- **"More"** opens a sheet from the bottom with the pages that are not on the bar. Choosing one
  closes the sheet; Escape, the close button and the browser's Back close it too, and focus
  returns to "More". While Timeline or Team is open, "More" is the marked item
  (`aria-current="true"`) and the page is marked inside the sheet.
- **Icons are decoration.** The name is always shown; nothing is told by an icon alone.
- **Count on Team.** The administrator of the open circle sees how many join requests are
  waiting: a figure up to 9, then "9+". On a phone the same figure is also on "More". The
  figure is hidden from screen readers; its meaning is read after the item's name ("Team, 2 join
  requests are waiting"), so the item is still called "Team". It is counted again with every
  fresh set of records and whenever the unread count moves; a failed count shows nothing (Team
  itself still lists the requests). Family members, caregivers and the care recipient have no
  count, and their screens do not ask for one.
- **What is marked.** The open page; none while Settings or the create or join view is in
  front, and none on the Notifications page (the bell is marked there).
- **Disabled** while a save runs, while a change waits in Sync, and until a care circle is open.

Unread notifications stay on the header bell, and waiting offline actions on the Sync chip, so
neither is repeated in the menu.

### Filters on a phone: one button, one sheet (UI/UX step 20, part 2; no API change)

Code: `app/src/ui/FilterPanel.tsx`; the screen width comes from `app/src/ui/use-narrow-screen.ts`
(740 px and below, the same figure as in the style sheet).

| Page | On the page on a phone | In the sheet | Sheet title |
| ---- | ---------------------- | ------------ | ----------- |
| Handovers | "Filters" button | Sort by, Status, Assignment, Type, Assignee, Overdue only | Filter handovers |
| Medications (Doses) | "Filters" button | Status, Medicine | Filter doses |
| Vault | Search title, "Filters" button | Category, Sort by, Archived records | Filter documents |
| Timeline | "Filters" button | Sort by, Activity type, From, To | Filter the timeline |

- **The button** reads "Filters", or "Filters (2)" with the number of filters that narrow the
  list. The order of a list is not counted. It is announced as opening a dialog.
- **The sheet** comes up from the bottom, as tall as its controls. The list behind follows each
  choice at once; nothing waits for the sheet to close. "Clear filters" is inside it when a
  filter is on.
- **Closing.** "Show results", the close button, Escape, a tap outside and the browser's Back
  all close it. The choices stay, and focus returns to the "Filters" button.
- **Why a sheet.** Before, the filters opened inside the page and pushed the list down: on
  Handovers six controls, on the Vault three rows of chips and three fields before the first
  document. Now the first records are on the first screen.
- **Wide screens are unchanged**: filters on the page on Handovers, Vault and Timeline; folded
  under the button on Doses.
- **Turning the phone** to a wide layout with the sheet open closes the sheet and shows the
  filters on the page, with the same choices.
- The controls in the sheet are the ones on the page of a wide screen (same names, same group
  names), so a rule or a test written for one holds for the other.

### Today page: Overview answers "what needs me today" (UI/UX step 21; no contract change)

Code: `app/src/Today.tsx`; rules and wording in `app/src/today-rules.mts`. Everything on the page
is worked out from the records the workspace has already loaded (the snapshot and, for the
administrator, the count of join requests the menu already reads); the page asks the server for
nothing of its own. One server change came with it: how far ahead the snapshot holds handovers. The menu item is still "Overview" and the address still ends `/overview`.

| Part | What it shows | Shown |
| ---- | ------------- | ----- |
| Title | "Today" and the date on the care circle's clock ("Sunday, 27 December") | Always |
| Getting started | The list of step 15, unchanged | Administrator, while items are open |
| Needs attention | Up to five lines, each with a button to its place; then "and 3 more" | Only when there is a line |
| Today's medicines | Progress bar and line, the next dose, up to three later doses | Always |
| Handovers next 7 days | The next three open handovers of today and the six days after, each with one status | Always |
| Emergency / SOS | Three facts, the first two people to call, what is missing | Always |
| Vault, Team | Two links with their counts ("12 documents", "4 members") | Always |

- **Needs attention**, most pressing first:
  1. handovers that are overdue ("… is overdue · Was due yesterday, 5:00 PM · Assigned to …");
  2. handovers assigned to this person that they have not accepted or declined;
  3. doses of today that nobody marked in time, as one line that names the first two;
  4. for administrators and family members, handovers due today or tomorrow with nobody
     assigned;
  5. for the administrator, people waiting to join ("10 or more" from ten).
  A handover is listed once, under the first rule it meets. Each button is named with its line
  ("Open handover: … is overdue"), so two buttons that read the same are told apart.
- **Today's medicines.** The bar and line are the ones Medications shows for the day. "Next
  dose" is the earliest scheduled dose nobody has recorded; it has **Taken** and **Skipped**,
  which open the recording dialog Medications uses (same reminder, same reasons, same request).
  The page follows the answer: the bar moves and the next dose changes. A missed dose is not
  offered here; it is in "Needs attention" and is recorded late on Medications. With every dose
  recorded the card says so; with none scheduled it says that.
- **Offline.** The page shows the day from the last copy. The next dose reads "Offline: record
  it on Medications.", where an offline record is kept until it can be sent; a dose with such a
  record waiting reads "Recorded offline, waiting to be sent." The page's links work like the
  menu: they wait only while a save runs or a change waits in Sync.
- **Handovers next 7 days** (title and window: owner decision, 27 December 2026). The card
  covers today and the six days after it on the care circle's clock, not Monday to Sunday: on
  a Tuesday it reaches to the end of Monday. The workspace holds the open handovers planned in
  those seven days, and every overdue one. The server works this out each time the records
  are read (`app/server/snapshot-window.mts`) and an open screen reads them again at least
  every 30 seconds, so the list moves on by itself at midnight. A cancelled or completed
  handover is not held: it leaves the list at the next read, within about five seconds of the
  change. A caregiver holds only their own ("Your handovers next 7 days"); with none the card
  reads "No open handover is planned in the next 7 days." Each row has
  one status, the first that applies: Overdue, Unassigned, Waiting for answer, In progress,
  Accepted. The title opens that handover on its own (its address, "Opened from a link").
  Administrators and family members also get "New handover".
- **Times** are said the way a person would, on the care circle's clock: "Today, 4:30 PM · in 2
  hours", "Tomorrow, 10:00 AM", "Yesterday, 5:00 PM", otherwise "Tue 29 Dec, 10:00 AM".
- **Gone**: the three bare counters (Open handovers, Unconfirmed doses, Accessible documents).
  Their figures are in the cards and links.
- **Emergency / SOS card** (`app/src/EmergencySummary.tsx`; owner decision, 27 December 2026).
  The long card with every detail and every contact gives way to a short one:
  - the recipient's name with date of birth and age when recorded, and "Open emergency view";
  - three facts: Blood group, Allergies, Conditions. An unrecorded one reads "Unknown";
  - **First to call**: the first two contacts in the Emergency view's order (ambulance contacts,
    then the others as saved). Each has **one** button: the contact's default number, written
    on the button ("+91 98765 43210"), a call link in the real flow and text in the synthetic
    flow, as in the Emergency view. A contact with more numbers says "2 more numbers in the
    emergency view";
  - "See all 6 contacts" when there are more than two; it opens the Emergency view, which lists
    every contact and every number;
  - what is missing, by name ("6 emergency details are missing: …"), with "Add missing details"
    for an administrator or family member who is online; it opens the editor under the card;
  - the emergency disclaimer and the consent line, as before.
  The other details (gender, preferred hospital, doctor, insurance) and every contact are in the
  Emergency view; the confirmation state of a contact is in the editor.
- **Contact editor** (the "Emergency contacts" form under the card, `GroupProfile` in
  `app/src/Groups.tsx`; rules in `app/src/contact-rules.mts`).
  - **Move up / Move down** on each contact when there are two or more. The order of the list is
    the order contacts are saved in (`priority`), and so the order of calling. Focus stays on
    the button of the contact that moved (on the other button at the top or bottom), and a
    screen reader hears "Vikram is now contact 2 of 3." Nothing is sent until "Save contacts".
    A line above the list says that the Today page shows the first two and that ambulance
    contacts come first in the Emergency view. Ambulance contacts always come first, on the
    card and in the Emergency view, whatever the saved order (confirmed by the owner, 27
    December 2026); the buttons order the contacts within that rule.
  - **Make default** beside each extra number that is complete. The default is the number saved
    first: it is the one on the Today card's button and the first button in the Emergency view.
    Choosing another makes the two numbers change places; the other numbers stay where they are.
  - Neither a move nor another default ends a contact's confirmation (server rule,
    `retainContactConfirmation`): the contact and its numbers are the same.

### Drawings on empty pages (UI/UX step 24; no API change)

Code: `app/src/ui/EmptyPicture.tsx`, drawn by `EmptyState` above its title; colours in
`styles.css` (`.empty-picture`), from the colour tokens. Style approved by the owner on 27
December 2026 from three samples: a simple line drawing on the Care ring, in the brand's teal
and ink. The owner asked that only the pages that already had an icon change; **Overview (the
Today page) is unchanged**.

| Drawing | Pages |
| ------- | ----- |
| `handovers` (clipboard with a tick) | No handovers yet; none shared with a caregiver |
| `medicines` (capsule and tablet) | No medicines recorded yet |
| `doses` (calendar with dots) | No doses on this day |
| `documents` (page with a padlock) | No documents yet; none shared with a caregiver |
| `timeline` (clock) | Nothing has happened yet |
| `team` (two people) | It's just you so far; no join requests |
| `invitations` (envelope with a plus) | No invitations |
| `no-match` (magnifier with a cross) | Every "nothing matches these filters / this search" |
| `failed` (cloud with "!", in amber) | Every "could not be loaded"; never teal, which reads as "all is well" |

- Decoration only: hidden from screen readers (`aria-hidden`); the title says what the page
  means. 160 px wide, 128 px on a phone.
- Each drawing carries `data-picture` with its name, for tests.

### Dark mode (UI/UX step 25; no API change)

Settings → Appearance (`#/settings/appearance`, new section after Profile) offers **Same as
device**, **Light** and **Dark** as three segmented choices (owner decision 27 December 2026).
The choice applies at once, is kept on this device only (`ovi.theme.v1`, `docs/04`) and is shared
by every tab of the browser; "Same as device" follows the device when it switches. The line under
the choice says what is in use now ("Follows this device, which is set to dark now.").

- `app/src/theme.ts` sets `data-theme="light"` or `"dark"` on `<html>` before the app is first
  drawn, follows the device's `prefers-color-scheme` and the `storage` event of other tabs, and
  sets the browser bar colour (`meta theme-color`: teal on light, `#0a0d12` on dark). Rules in
  `app/src/theme-rules.mts`; the card is `app/src/ThemeSetting.tsx`.
- `styles.css`: every colour is a token. New tokens in this step: warning and danger borders,
  a warning accent, the emergency red (`--color-emergency`, `--color-emergency-pressed`,
  `--color-on-emergency`), text on a filled button (`--color-on-primary`), blue, purple, green
  and orange for status pills and timeline kinds, `--color-text-secondary`,
  `--color-border-hover`, `--color-primary-faint`, `--color-primary-border`, `--color-focus-ring`,
  `--color-backdrop`, and `--color-paper` for what is always drawn on white (QR codes, PDF pages).
  Near-identical literal colours were merged into one token; the light page looks the same.
- Dark values (third set, 31 December 2026: the owner found the second set dull and named GitHub's dark theme as the look to aim for): blue-black neutral layers that can be told apart, canvas `#0a0d12`, surface `#151b23`, muted surface `#1c232d`, borders `#2d3540` and `#3d4652`; text `#f0f6fc`, secondary text `#9aa4b0`; a brighter teal `#2fc7b6` as primary (the brand kit's teal on dark is `#3fb3a6`; the logo files keep it) with dark text on filled buttons; status colours with more colour in them: green `#56d364`, amber `#e3b341`, red `#ff7b72`, blue `#79c0ff`, purple `#d2a8ff`, orange `#ffa657`, each on its own dark tint. "Success" is green in dark mode, no longer the teal of the buttons. The second set (27 December, made darker on the owner's request) was canvas `#060a0c`, surface `#0d1316`. Every text
  colour is at least 4.5:1 against the surfaces it is used on. Emergency buttons stay red
  (`#d63a30`) with white text. Status pills keep their words and their hue.
- The Care ring mark is drawn inline (`OviMark` in `src/Brand.tsx`) in the brand block, the
  header and the loader, with its colours in `public/boot.css`, so it is light on a dark page.
  Before the app script runs, the boot loader follows the device's setting only.
- QR codes and the saved invitation picture stay black on white in both modes.
- Checked by `tooling/e2e/appearance.spec.mjs` and the live QA-UI-06
  (`tooling/live-e2e/dark-mode.spec.mjs`), which runs the axe checks, colour contrast included,
  on the sign-in screen, the six pages, the Emergency view and Settings in dark mode.

### Week view on Medications (UI/UX step 26; REST 2.24.0)

Medications has three views: **Doses** (one day), **Week** (new) and **Medicines**. Owner decisions
27 December 2026: the last seven days ending today, with "Earlier" and "Later"; one summary request
on the server (`GET /groups/{groupId}/dose-summary`, `docs/03`).

- Heading: "Last 7 days · 21–27 December" for the week that ends today, otherwise the dates
  ("28 November – 4 December", with the year when it is not this year). "Earlier" and "Later" move
  by seven days; "Later" is disabled on the week that ends today.
- The line under it, with the progress bar: "23 of 28 doses taken · 2 missed · 1 skipped · 2 still
  to come today · 3 as needed" (cancelled doses are left out; "not marked yet" for an earlier week).
- A legend: Taken (tick), Missed (!), Skipped (dash), Not yet (empty circle), and "+1 As needed" when
  the week has any. A mark is never colour alone: each has its sign, and the legend and the box's
  name say it in words.
- One card per medicine in name order: name and dose, its instructions, "Stopped" for a medicine
  no longer given, then seven day boxes (weekday, day, marks in time order, "+N" for as-needed).
  Today's box has a teal frame and `aria-current="date"`. Each box is a button named in words
  ("Open Wednesday 23 December for Amlodipine: 1 taken, 1 missed") and opens that day on Doses.
- On a phone the boxes stay in one row of seven and the marks stack.
- Loading placeholders on the first load; another week keeps the one on screen, dimmed. A failed
  load says "The week could not be loaded." with "Try again"; a week with no medicine says so.
- The week is read again with every fresh set of records, so a dose recorded on Doses or Today
  shows here at once.
- Code: `app/src/DoseWeek.tsx`, `app/src/dose-week-rules.mts`; styles under "Medications → Week".

### Simple view for the care recipient (UI/UX step 28; no API change)

Owner decisions 27 December 2026: only members whose role in the open circle is care recipient get
it; their menu has three pages, **My day**, **Medicines** and **Family**, with "Show the full app".

- Menu: My day (Overview), Medicines (Medications), Family (Team), with the same icons; the page
  title follows the menu name. On a phone the bottom bar holds the three, without "More". A page
  outside the menu that a link or the bell opens keeps its own name.
- Body text is 18 px on every page of the simple view (`.simple-view`).
- My day (`app/src/MyDay.tsx`), under the title and date: "Good afternoon, Sunita" (the hour on the
  circle's clock, the first name); **Your medicines**: the next dose large ("Next · 2:00 PM",
  name and dose, instructions) with "I took it" (primary, full width, 60 px) and "I did not take
  it", which open the recording dialog used everywhere; then the rest of today's doses; with
  nothing left, "Nothing more today: every medicine of today has been recorded." **Coming up**: the
  next open handovers of the next 7 days, read only; an overdue one is left out. **Call family**:
  the first two contacts in the emergency view's order, ambulance first, each with its call
  button (`app/src/CallList.tsx`, shared with the emergency card). **Open my emergency details**:
  a full-width button with a red border that opens the Emergency view.
- "Show the full app" (a link under every page) switches to the full workspace; "Back to the simple
  view" (a link under Today's date) returns. The choice is kept per person, circle and device.
- Offline, My day shows the last copy and says to record a dose on Medicines.

### Profile pictures (31 December 2026; REST 2.26.0)
Owner decisions: each member's own picture; seen by the members of their care circles and by the
administrator of a circle they have asked to join; fitted by moving and zooming.

- **Settings → Profile** opens with the card "Your picture" (`app/src/ProfilePicture.tsx`), above
  "Your name": the picture or the first letter at 88 pixels, a line on who sees it, and the
  buttons "Choose a picture" (then "Change picture"), "Take a photo" (only where the main pointer
  is a finger, as in the Vault) and "Remove picture" (asks first: "Remove your picture?").
- **"Position your picture"** is a `FormDialog`: the photo in a round frame, a line of help, a
  Zoom slider from 1 to 4, "Back" and "Save picture". The photo is dragged with a finger or the
  mouse, pinched with two fingers, or moved with the arrow keys once the frame has focus (Shift
  for larger steps); the frame never leaves the photo. Closing with a photo chosen asks first. A
  refusal is said inside the dialog, which stays open. Crop rules: `app/src/picture-rules.mts`.
- A file that is not a picture, or one smaller than 64 pixels, is explained under the buttons and
  no dialog opens.
- **`Avatar`** (`app/src/ui/Avatar.tsx`) draws a person's round mark everywhere: the picture when
  the list says they have one and it could be loaded, otherwise the initial as before. It is
  decoration (hidden from assistive technology); the name is always written beside it. Used by
  the account button in the header, the member and join-request rows on Team and the assignee on
  a handover card. Notifications and the timeline still show initials.
- Pictures are asked for once per person and version and kept in memory
  (`app/src/picture-store.ts`); a failed or refused request is not repeated for a minute. After a
  save the person's own picture is shown from what was sent, and the list of members is read
  again so their own row on Team shows it.
- Checked by `tooling/e2e/profile-picture.spec.mjs`, which reads the saved picture's size and
  colours back, and by `tests/picture-crop-rules.test.mjs`.

