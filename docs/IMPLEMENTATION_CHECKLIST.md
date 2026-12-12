# Implementation Checklist

Status legend: `[x]` done and verified by build and tests · `[~]` partly done (see note) · `[ ]` not started.

Last verified: 2026-12-11. See [Verification](#verification) for the commands and results.

## M0 — Project foundation
- [x] package.json manifest and contributions
- [x] TypeScript configs (extension/core, webview, integration tests)
- [x] esbuild + Tailwind build script
- [x] ESLint with module boundary rules
- [x] Vitest config (core and webview projects)
- [x] VS Code launch/tasks configs

## M1 — Core HTTP engine
- [x] Shared models and IDs
- [x] URL validation
- [x] Variable substitution and resolution
- [x] Auth application (none, bearer, basic, API key, custom, inherit)
- [x] Body building (JSON, text, XML, url-encoded, multipart)
- [x] HTTP client: timings, redirects, decompression, size limit, timeout, cancellation, TLS errors
- [x] Redaction helpers
- [x] Unit tests

## M2 — Analysis engine
- [x] Content analysis (JSON/HTML/XML/text/binary/empty)
- [x] JSON parse with error location; XML pretty printer; binary sniffing; cookies
- [x] Structural JSON diff
- [x] JSON Schema inference + AJV validation with JSON paths
- [x] TypeScript interface generator (nested, optional, enum suggestions)
- [x] Performance stats and warnings
- [x] Unit tests

## M3 — Storage and domain services
- [x] Atomic JSON file store with corruption quarantine
- [x] Collections repository + tree operations
- [x] Environments repository + secret variables
- [x] History repository (index + bodies, caps)
- [x] Schemas, specs, templates, baselines, monitors repositories
- [x] Import/export with secret stripping and redaction report
- [x] Unit tests

## M4 — Extension host
- [x] Activation and service composition
- [x] Redacting logger
- [x] Tree views: collections, history, environments, OpenAPI, monitors
- [x] Commands (every contributed command has a handler; checked by an integration test)
- [x] Request panel + message protocol + validation
- [x] Status bar environment switcher
- [x] Native diff provider
- [x] Panel serializer (restore after reload)

## M5 — Webview UI
- [x] Theme tokens mapped to VS Code variables (light, dark, high contrast)
- [x] Request builder (method, URL, params, headers, body, auth, settings, tests, scripts, schema)
- [x] Response inspector (pretty, tree, raw, preview, headers, cookies, timing, tests, validation, types, diff, history, request)
- [x] JSON tree with search, copy value/path
- [x] Keyboard shortcuts
- [x] Visual check in light and dark themes (request, timing, validation, runner, monitor dashboard)

## M6 — OpenAPI
- [x] Parse JSON/YAML, internal $ref resolution
- [x] Endpoint list tree + documentation view
- [x] Request generation from operations
- [x] Contract validation of responses
- [x] Breaking change detection between spec versions
- [x] Unit tests

## M7 — Advanced features
- [x] Assertions (regression tests) and baselines
- [x] Collection runner (batch, iterations, delay, stop on failure)
- [x] Request chaining via extraction
- [x] Script sandbox (QuickJS) with consent (also smoke-tested as a minified bundle)
- [x] Health monitors
- [x] HTML report export
- [x] Templates and duplication
- [x] Keyboard shortcuts (global)

## M8 — Release readiness
- [x] Documentation set: README, USER_GUIDE, ARCHITECTURE, CONTRIBUTING, CHANGELOG, SECURITY, LICENSE, ROADMAP, THIRD_PARTY_NOTICES, docs/PUBLISHING_CHECKLIST.md
- [x] 0.1.0 marked as a Preview Release (`"preview": true`; description, README, CHANGELOG, USER_GUIDE and PDF guide say so), with a Known limitations section
- [x] Third-party license notices generated from the bundled production dependencies and shipped in the VSIX
- [x] Pre-release security review of credential storage, request handling and logging. Fixed: credential headers with ordinary names (set by the Auth tab, or containing a secret) are now dropped on cross-origin redirects; HTML response reports now hide `Set-Cookie` and similar headers and echoed secrets; the script approval dialog says when a script is too long to show in full
- [x] Icon and marketplace metadata: icon, categories, keywords, gallery banner, publisher `Zen`, and `repository`, `bugs` and `homepage` links to github.com/ZoroZen3/api-response-inspector
- [~] GitHub Actions CI (Windows/macOS/Linux matrix), release workflow and Dependabot. Actions are on their current Node 24 majors and pass actionlint. They have not run on GitHub yet because the repository has no remote; the same steps were run locally on Windows and in a Linux container.
- [x] Integration tests (VS Code 1.150.0 on Windows and Linux, against the production build; VS Code 1.90.0 on Linux)
- [x] VSIX packaging verified (`npm run package`: 14 files, about 657 KB)

## Verification

Results on 2026-12-11 with Node 22, on Windows 11 and in a Debian 12 Linux container (`node:22-bookworm-slim`, fresh `npm ci`). macOS is covered by the CI matrix on the first push.

| Command | Windows 11 | Linux |
|---|---|---|
| `npm run typecheck` | No errors (three projects) | No errors |
| `npm run lint` | No errors | No errors |
| `npm test` | 10 files, 159 tests passed | 10 files, 159 tests passed |
| `npm run package` | 14 files, about 657 KB; one warning: missing `repository` field | Same; identical `THIRD_PARTY_NOTICES.md` |
| Integration tests, VS Code 1.150.0, production build | 6 passed | 6 passed (under `xvfb-run`) |
| Integration tests, VS Code 1.90.0 (oldest supported) | Not run: an older VS Code cannot start while another VS Code is open on Windows | 6 passed (test runner on Mocha 11 for this run; see CONTRIBUTING.md) |
| actionlint 1.7.12 on `ci.yml` and `release.yml` | No errors | |

Resolved test issue: the unit tests used to fail now and then while loading, with `TypeError: Cannot read properties of undefined (reading 'config')` or "Vitest failed to find the runner". The cause is a lower-case drive letter in the working directory on Windows (`d:\project`, as VS Code's terminal can start it). Vitest then loads a second copy of itself. `npm test` now starts Vitest through `scripts/vitest.mjs`, which normalises the drive letter. From a `d:\` working directory, `npx vitest run` failed all 10 files, and `npm test` passed all 159 tests.
