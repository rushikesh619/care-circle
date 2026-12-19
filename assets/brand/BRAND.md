# Ovi brand kit and rebrand instructions

Instructions for Claude Code to rebrand the `rushikesh619/care-circle` app from **CareCircle** to **Ovi**. Decided on 19 December 2026.

> **Status: provisional.** The name "Ovi" and the Care ring mark still need a trademark check in India (classes 9, 42 and 44). The same name is already used by an Uzbek medical app ("OVI", OVI UNICORN). Keep the change easy to reverse: one branch and one PR, and no renamed infrastructure.

## 1. The brand

| Item | Value |
|---|---|
| Product name in sentences | **Ovi** ("Open Ovi to see details") |
| Wordmark | always lower case **ovi**, Inter Bold, tight letter-spacing (−0.045em) |
| Tagline | Care, coordinated. |
| Mark | "Care ring": six teal arcs around one ink dot. The dot is the person cared for; the arcs are family, caregivers and, later, clinics. |
| Teal (primary) | `#087B70` (already the app's `--primary` teal) |
| Ink | `#172D35` |
| Teal on dark | `#3FB3A6` |
| Mist | `#E3F1EF` |

Small-size rule: at **24px and below** use the favicon geometry (thicker arcs, square ends), so the six gaps stay visible. `favicon.svg` already does this.

## 2. Files in this kit

| File | Use | Copy to |
|---|---|---|
| `ovi-mark.svg` | Mark on light backgrounds (sidebar, auth header) | `app/public/ovi-mark.svg` |
| `ovi-mark-dark.svg` | Mark on dark backgrounds | `app/public/ovi-mark-dark.svg` |
| `ovi-logo.svg` | Mark + "ovi" wordmark, outlined paths, light | `app/public/ovi-logo.svg` |
| `ovi-logo-dark.svg` | Same, for dark backgrounds | `app/public/ovi-logo-dark.svg` |
| `favicon.svg` | Browser favicon; switches colours in dark mode | `app/public/favicon.svg` |
| `favicon-32.png` | PNG favicon fallback | `app/public/favicon-32.png` |
| `apple-touch-icon.png` | iOS home screen, 180×180 | `app/public/apple-touch-icon.png` |
| `icon-192.png`, `icon-512.png` | PWA / Android icons | `app/public/` |
| `ovi-app-icon.svg` | App-store / social avatar master | `assets/brand/ovi-app-icon.svg` |

Keep a copy of every file in `assets/brand/`, which is the source of truth. `app/public/` holds the served copies.

## 3. Changes to make

Follow `CODING_STANDARDS.md` and the repo's existing conventions. Do this as **one separate branding increment**, not inside a feature phase, and record it in the phase tracker in `docs/07_Implementation_QA_Roadmap.md`.

### 3.1 `app/index.html`
Replace the current `<link rel="icon" ...carecircle-logo.png>` with:

```html
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<meta name="theme-color" content="#087B70" />
<title>Ovi — Staging</title>
```

### 3.2 `app/src/main.tsx`: three `.brand` blocks (auth shell ×2, workspace sidebar ×1)
- `src="/carecircle-logo.png"` → `src="/ovi-mark.svg"`. Keep `alt=""`: the name is in the text next to it, so the image is decorative.
- `<strong>CareCircle</strong>` → `<strong>ovi</strong>` (lower-case wordmark). Keep `<small>CARE COORDINATION</small>`.
- The three footers: `CareCircle · Synthetic staging foundation · Not for clinical use` → `Ovi · Synthetic staging foundation · Not for clinical use`.
- Better still, extract the repeated brand block into one small `Brand` component (DRY), used in all three places.

### 3.3 `app/src/styles.css`
- `.brand strong`: add `letter-spacing: -0.03em; text-transform: none;` so the lower-case wordmark looks right.
- `.brand-logo` stays at 48px. An SVG needs no `object-fit`, but it does no harm.

### 3.4 User-facing server text (product name only)
- `app/server/email.mts`: default `EMAIL_FROM_NAME` fallback `'CareCircle'` → `'Ovi'`; subjects and body text "CareCircle" → "Ovi".
- `app/server/notification-email.mts`: "CareCircle" → "Ovi" in subject and body text.
- `app/server/auth.mts`: TOTP `otpauth://totp/CareCircle:` and `issuer=CareCircle` → `Ovi`. This changes only the label shown in authenticator apps for **new** enrolments. Existing enrolled secrets keep working; mention this in the PR.
- `app/server/swagger.mts`: page title and `<h1>` → "Ovi API".
- `app/server/index.mts` startup log line: optional.

### 3.5 Do **not** rename
Repository name, npm package names, environment variables (`CARE_CIRCLE_*`), the `X-CareCircle-QA-Run` header, database or collection names, Render service names, GitHub workflow names. These are infrastructure; renaming them is risky and gains nothing for users.

### 3.6 Tests and QA
These assert on the old text and must be updated alongside the code: `app/tests/email.test.mjs`, `app/tests/notification-email.test.mjs`, `app/tests/mfa-qr.test.mjs`, `app/tests/config.test.mjs`, `app/qa/run.mjs`, `app/qa/data-evidence.mjs`. Add one test that the issuer in the TOTP URI is `Ovi`. Run the full lint, format and test suite.

### 3.7 Docs
- `README.md` and `docs/05_UI_Design_System.md` § Branding: record that the **Ovi Care ring** mark is selected (provisional, pending trademark check). Replace "final logo not approved" wording accordingly.
- `CHANGELOG.md`: one line for the rebrand.
- After all references are gone, delete `app/public/carecircle-logo.png`. Leave the historical concepts in `assets/logo-concepts/` and `archive/` untouched.

## 4. Done when
- No `CareCircle` text remains in user-facing UI, emails, the TOTP label or the API docs page (`grep -rn "CareCircle" app/src app/server` shows only infrastructure identifiers).
- The favicon shows the Care ring in light and dark browser tabs.
- All tests, lint and formatting pass in CI.
