# CareCircle engineering standards

## Scope and runtime

The active application is app/ (React 18 / TypeScript / Node ES modules). The historical prototype remains a reference and its existing tests still run; do not autoformat or rewrite archived reference files. Use Node 22.18.0 or newer and ES2024 as the language baseline. Frontend TypeScript uses strict mode and Bundler resolution; migrated server `.mts` modules use strict mode, NodeNext resolution and erasable syntax for native Node type stripping. Existing `.mjs` entry points remain compatible. Vite's bundle target is unchanged: browser compatibility is a separate build concern.

## Required conventions

- Two spaces, single quotes, semicolons, trailing commas, LF, 100-character preferred print width. Prettier owns formatting; the width is not a hard line limit.
- ESM imports/exports, const when not reassigned, no var, strict equality, no debugger, eval or dynamic Function constructor.
- PascalCase React components, camelCase variables/functions, uppercase constants when they are true named constants.
- Explicit API/domain types, unknown at untrusted boundaries, runtime validation before use. Do not introduce new explicit any or unsafe casts to hide errors.
- Await or return promises; intentionally detached promises must have an explicit error-handling path. Never use void simply to conceal a rejected promise. Hooks must declare real dependencies; do not suppress lifecycle findings without reviewed reasoning.
- Use semantic elements, accessible labels and keyboard interactions. Preserve the role, group scope, versioning, idempotency and audit constraints when refactoring.
- Never commit .env, tokens, patient details, connection strings, invitation codes or cloud credentials. Use synthetic test fixtures. Do not log request bodies, secrets or raw health data.

## Commands

Run from app/ after `npm ci`:

| Command | Purpose |
| --- | --- |
| npm run check:contracts | Verify generated API types and response schemas against OpenAPI |
| npm run generate:api | Regenerate contract types after reviewed API schema changes |
| npm run check:syntax | Parse active JavaScript and erasable server TypeScript modules without executing them |
| npm run lint | ESLint 9 flat config, ES2024, zero warnings |
| npm run lint:fix | Apply supported ESLint fixes, fail on remaining violations |
| npm run format | Prettier on active app files |
| npm run format:check | Read-only formatting check |
| npm run typecheck | Strict frontend and migrated backend TypeScript compiler checks |
| npm test | Existing application and prototype unit tests |
| npm run build | Vite production bundle |
| npm run validate | All checks in sequence, stops at first failure |

The ESLint config applies JS recommended rules to Node and browser modules and type-aware rules to TypeScript; React, Hooks and JSX accessibility rules apply to TSX. Prettier compatibility config comes last. Type-aware rules cover frontend TypeScript and migrated server `.mts` files. Remaining JavaScript routes retain the JavaScript recommended rules; they are not claimed to be strictly type-checked. No unchecked repository-wide casts or ts-nocheck migration shortcuts.

Husky installs from app/ into app/.husky (Git root is the parent). The pre-commit hook invokes lint-staged from app/, applies fixes and formatting to staged active app files, and rejects remaining errors. CI is the independent validation boundary; hooks can be bypassed by Git and are not a security control. Configure required status checks in GitHub branch protection after the first green run; no branch protection setting is changed by this commit.

## Initial adoption / known debt

The previous 496 lint errors are resolved. Run 48298509174 verified zero ESLint errors, Prettier, contract drift checks, strict frontend and migrated backend TypeScript, 58 unit tests and Vite build; its only failure was a native Node syntax-check edge case on one standalone `.mts` file. The syntax checker now strips erasable TypeScript before parsing. The permanent quality workflow remains the authoritative check for each commit.

Frontend generic records were replaced with contract-derived types and structural runtime validation. Fifteen of the 24 existing server implementation modules have been migrated to strict TypeScript, including domain and identity helpers, Atlas connection and transactions, scheduling, DTO validation, storage, retention, reconciliation and operator tools. The remaining nine implementation modules are `auth.mjs`, `care-service.mjs`, `groups.mjs`, `handovers.mjs`, `history.mjs`, `index.mjs`, `medications.mjs`, `notifications.mjs`, and `vault.mjs`. Complete backend migration is still a release engineering requirement. Their business logic has not been reclassified as TypeScript merely by renaming files.

The npm-generated app/package-lock.json is committed and `npm ci` succeeded on GitHub Actions. Use `npm ci` locally and in CI for reproducible installs; use `npm install` only for deliberate dependency updates and commit the reviewed lockfile. Do not use --force / --legacy-peer-deps to hide dependency conflicts.

Quality checks use no Atlas/AWS credentials and do not start the backend or worker. Passing these checks is not production acceptance or live security/integration testing. The original 78 findings remain tracked.
