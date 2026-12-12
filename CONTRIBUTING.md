# Contributing

Thanks for helping improve API Response Inspector. This page explains how to build, test and change the extension.

## Setup

Requirements: Node.js 20 or later (CI uses 22), npm, and VS Code 1.90 or later.

```sh
npm ci
npm run build
```

Open the folder in VS Code and press `F5` (**Run Extension**). A second VS Code window opens with the extension loaded from `dist/`. Run `npm run watch` in a terminal to rebuild on every change, then reload the window (**Developer: Reload Window**) to pick up the changes.

The workspace recommends the ESLint, esbuild problem matchers, Vitest and Extension Test Runner extensions.

## Scripts

| Command | What it does |
|---|---|
| `npm run build` | Development build: `dist/extension.js`, `dist/webview.js`, `dist/webview.css`, with source maps |
| `npm run build:prod` | Minified build without source maps (used for packaging) |
| `npm run watch` | Rebuild on change |
| `npm run typecheck` | `tsc` for the extension and core, the webview, and the integration tests |
| `npm run lint` | ESLint, including the module boundary rules |
| `npm test` | Unit tests with Vitest. Use this rather than `npx vitest`: it starts Vitest through `scripts/vitest.mjs`, which avoids a Windows failure when the folder path has a lower-case drive letter |
| `npm run notices` | Regenerates `THIRD_PARTY_NOTICES.md` (also runs automatically before packaging) |
| `npm run test:integration` | Builds, downloads VS Code if needed, and runs the integration tests inside it. Set `VSCODE_TEST_VERSION` (for example `1.90.0`) to test another VS Code version. Versions as old as 1.90 bundle a Node.js that Mocha 12 (used by `@vscode/test-cli`) does not support; for those, force Mocha 11 with an npm `overrides` entry in a scratch copy of the project |
| `npm run check` | Typecheck, lint and unit tests together; run this before opening a pull request |
| `npm run package` | Builds a `.vsix` with `vsce` |

## Project layout

Read `ARCHITECTURE.md` first. In short:

```
src/
  <domain>/      core logic: api-client, environments, openapi, runner, ...
                 no imports from vscode, react, src/extension or src/webview
  shared/        models, message protocol and helpers used by every layer
                 (no Node built-ins, because the webview imports it too)
  extension/     everything that talks to the VS Code API
  webview/       React UI; talks to the extension only through messages
tests/
  unit/          Vitest tests for the core
  webview/       Vitest tests for webview logic (Node environment, no DOM)
  integration/   Mocha tests that run inside VS Code
  fixtures/      OpenAPI specs, TLS test certificates, the integration workspace
  helpers/       local HTTP/HTTPS test servers
```

ESLint fails the build if a core module imports `vscode` or `react`, or if `src/shared` imports a Node built-in.

## How to make a change

- **Logic goes in the core**, with unit tests. The extension and webview layers should stay thin: they adapt core functions to VS Code and to the UI.
- **New webview messages** are added to `src/shared/messages.ts` and to the zod schema in `src/extension/protocol.ts`. The extension never trusts a message that the schema did not accept.
- **New settings** go in `package.json` (`contributes.configuration`) and `src/extension/config.ts`. Document them in `README.md`.
- **New commands** go in `package.json` (`contributes.commands`, with menus and a `when` clause), and get registered in `src/extension/commands/`. The integration test fails if a declared command has no handler.
- **Stored data** goes through a repository in `src/storage/`, validated with zod on load. If you change a stored shape, keep reading the old one or add a migration.
- **UI** uses the Tailwind theme tokens in `src/webview/styles.css`, which map to VS Code's `--vscode-*` colours. Do not hard-code colours. Check the result in a light theme, a dark theme and a high-contrast theme. Every control must work from the keyboard and have an accessible name.

## Rules that are not negotiable

These come from the project's security model (see `SECURITY.md`):

- Secrets never reach the webview, logs, history, collection files or exports. Use SecretStorage through `SecretStore`, and redact with `src/shared/redaction.ts`.
- Never add a global switch that disables TLS verification.
- Never run code from a collection outside the QuickJS sandbox, and never without the script consent check.
- Never report a timing that was not measured. Use `null` with a reason.
- No telemetry and no network calls that the user did not ask for.
- No buttons or commands that do nothing. If a feature is not finished, it is not shown.

## Tests

- Unit tests use real local servers from `tests/helpers/` rather than mocking the network.
- Add a test for every bug fix that fails without the fix.
- Webview logic lives in plain functions (`src/webview/lib/`, or exported helpers next to a component) so it can be tested without a DOM.
- Integration tests run in a real VS Code. To debug them, install the Extension Test Runner extension and run them from the Testing view; it reads `.vscode-test.mjs`. On Linux CI they run under `xvfb-run`.

## Pull requests

- Keep each pull request to one change, and describe what it changes for users.
- Run `npm run check` and `npm run build` before pushing. CI runs the same checks on Windows, macOS and Linux, plus the integration tests.
- Add a line to `CHANGELOG.md` under **Unreleased** for anything a user would notice.
- Update `README.md` or `USER_GUIDE.md` when behaviour changes.

## Releasing (maintainers)

1. Move the **Unreleased** entries in `CHANGELOG.md` under the new version.
2. Update `version` in `package.json` and run `npm install` to update the lockfile. Then run `npm run notices` and commit `THIRD_PARTY_NOTICES.md` if it changed. Packaging regenerates it anyway, so the VSIX always carries the licenses of the dependencies it bundles.
3. Commit, then tag `vX.Y.Z` and push the tag. The release workflow runs the checks, builds the VSIX and attaches it to a GitHub release. It also publishes to the Marketplace when the repository variable `PUBLISH_TO_MARKETPLACE` is `true`. Publishing uses Marketplace Trusted Publishing (OpenID Connect), so no token is stored: create a Trusted Publishing policy for this repository and `release.yml` on the publisher's management page first.
