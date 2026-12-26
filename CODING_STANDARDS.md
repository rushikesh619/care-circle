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

The ESLint config applies JS recommended rules to Node and browser modules and type-aware rules to TypeScript; React, Hooks and JSX accessibility rules apply to TSX. Prettier compatibility config comes last. Type-aware rules cover frontend TypeScript and all server `.mts` implementations. JavaScript compatibility entry points, tooling and tests retain the JavaScript recommended rules. No unchecked repository-wide casts or ts-nocheck migration shortcuts.

Husky installs from app/ into app/.husky (Git root is the parent). The pre-commit hook invokes lint-staged from app/, applies fixes and formatting to staged active app files, and rejects remaining errors. CI is the independent validation boundary; hooks can be bypassed by Git and are not a security control. Configure required status checks in GitHub branch protection after the first green run; no branch protection setting is changed by this commit.

## Initial adoption / known debt

The previous 496 lint errors are resolved. Run 48298509174 verified zero ESLint errors, Prettier, contract drift checks, strict frontend and migrated backend TypeScript, 58 unit tests and Vite build; its only failure was a native Node syntax-check edge case on one standalone `.mts` file. The syntax checker now strips erasable TypeScript before parsing. The permanent quality workflow remains the authoritative check for each commit.

Frontend generic records were replaced with contract-derived types and structural runtime validation. All 24 original server implementation modules are now strict, erasable TypeScript (`.mts`), including the nine API route/service modules. Existing `.mjs` entry points are compatibility wrappers, not duplicate implementations. The server uses native Node 22.18.0+ TypeScript execution, typed persistence and request contracts, and explicit runtime validation at input boundaries. GitHub Actions run 48314558070 passed strict compilation, ESLint, formatting, contract drift validation, 60 tests and build, including route-mount and registration rejection smoke tests. Live service integration and browser regression testing remain separate requirements.

The npm-generated app/package-lock.json is committed and `npm ci` succeeded on GitHub Actions. Use `npm ci` locally and in CI for reproducible installs; use `npm install` only for deliberate dependency updates and commit the reviewed lockfile. Do not use --force / --legacy-peer-deps to hide dependency conflicts.

Quality checks use no Atlas/AWS credentials and do not start the backend or worker. Passing these checks is not production acceptance or live security/integration testing. The original 78 findings remain tracked.

## Mandatory preflight before promotion

Run `npm ci` and `npm run preflight` from app/ before pushing. The pre-commit hook
formats and lints staged files; the pre-push hook runs the complete read-only
preflight (contract drift, syntax, zero-warning ESLint, Prettier, strict types,
coverage and QA build). Never use --no-verify to bypass failures.

Remote/API-generated commits do not execute local Git hooks. Prepare them on a
separate qa/preflight-* candidate branch and run the Candidate preflight,
standard quality, targeted Phase 2 and full synthetic QA workflows. Promote
only the exact tested commit after all applicable workflows finish successfully,
using a non-force fast-forward with an expected-head check. If the target
branch has moved, rebase or integrate on the candidate branch and revalidate.
Do not promote after a formatting guess, a failed or cancelled check, or an
unverified source change. This is a development procedure, not server-enforced
branch protection; configure required checks and restrict direct pushes in
repository settings for enforcement across all contributors.

## CI execution and retry policy

- Use Node 22.18 or newer within major 22, `npm ci`, and `npm run preflight` from app/ before committing or pushing changes. Run `npm run qa:full` for changes that affect integration or security behavior. Keep the existing Husky hooks enabled.
- API-based commits bypass local hooks: validate the exact candidate on the QA branch and do not promote until all applicable workflows pass. Do not claim local checks passed unless they actually ran.
- For deterministic source, configuration, dependency, formatting or lint failures, fix the source and validate a new commit. For a confirmed temporary runner, network or service failure, use Actions > Re-run jobs > Re-run failed jobs, or `gh run rerun RUN_ID --failed`. Retries retain the original commit SHA.
- All four workflows support manual dispatch when GitHub makes the workflow available from the default branch. New runs on the same workflow/ref cancel obsolete in-progress runs. npm download caching uses committed lockfiles; `npm ci` remains mandatory and node_modules is not cached.
- Do not add workflow-level path exclusions to the required candidate gates until branch protection and dependency coverage are established. The full QA security scans include repository-wide content and history; documentation-only changes can still affect these checks. Preserve all checks and coverage thresholds.
