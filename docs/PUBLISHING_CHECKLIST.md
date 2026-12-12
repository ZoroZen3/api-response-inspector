# Publishing checklist: 0.1.0 Preview Release

Work through the sections in order. Sections A and B are done. Sections C to G need your accounts or your decisions.

## A. Release contents (done)

- [x] Version `0.1.0` in `package.json`, `README.md`, `CHANGELOG.md`, `USER_GUIDE.md` and the PDF guide.
- [x] `"preview": true` in `package.json`, so the Marketplace shows a Preview badge. The description starts with "Preview Release:".
- [x] README: a Preview Release notice and a **Known limitations** section with 10 items. The PDF guide (chapter 8) has the same list.
- [x] `THIRD_PARTY_NOTICES.md` lists the licenses of the 14 bundled packages. Packaging regenerates it, and it is included in the VSIX.
- [x] The VSIX has 14 files: the three bundles in `dist/`, the icons, `package.json`, README, CHANGELOG, LICENSE, SECURITY, USER_GUIDE and THIRD_PARTY_NOTICES. It has no source maps, tests, sources, PDF or `node_modules`.

## B. Checks (done)

Run on 11 December 2026 with Node 22, on Windows 11 and in a Debian 12 Linux container (fresh `npm ci`). macOS runs in CI on the first push.

- [x] Type checks (three projects) and lint: no errors on Windows or Linux.
- [x] Unit tests: 159 passed in 10 files on Windows and on Linux.
- [x] Tests inside VS Code 1.150 (current): 6 passed on Windows and on Linux, against the production build that was packaged.
- [x] Tests inside VS Code 1.90 (oldest supported): 6 passed on Linux, against the production build. For this run only, the test runner used Mocha 11, because Mocha 12 needs a newer Node.js than VS Code 1.90 includes. The extension was unchanged.
- [x] VSIX contents:
  - the Marketplace manifest says "Public Preview";
  - the bundles are byte-identical to the tested build;
  - it contains no local paths, user names, emails, keys or source maps.
- [x] Packaging on Linux gives the same 14 files and a byte-identical `THIRD_PARTY_NOTICES.md`.
- [x] All relative imports match the file names' upper and lower case. Linux and macOS are case-sensitive.
- [x] Every keyboard shortcut has a macOS (Cmd) variant. The extension code never branches on the operating system and runs no shell commands.
- [x] Workflows use the current Node 24 versions of the GitHub actions (checkout v7, setup-node v7, cache v6, upload-artifact v7). actionlint 1.7.12 reports no errors.
- [x] Security review of credential storage, request handling and logging. Three fixes, each with a test:
  - Credential headers with ordinary names are now dropped on cross-origin redirects. This covers headers set by the Auth tab (for example `Ocp-Apim-Subscription-Key`) and headers containing a secret.
  - HTML response reports hide `Set-Cookie` and similar headers, and secrets the server echoed back.
  - The script approval dialog says when a script is too long to show in full.
- [x] The occasional unit-test startup failure on Windows is fixed. It was caused by a lower-case drive letter; `npm test` now avoids it.

## C. Your details (done)

- [x] **Marketplace publisher ID:** `Zen`, so the extension ID is `Zen.api-response-inspector`.
- [x] **GitHub repository:** <https://github.com/ZoroZen3/api-response-inspector> (public).
- [x] Updated: `publisher`, `repository`, `bugs` and `homepage` in `package.json`; `EXTENSION_ID` in `tests/integration/extension.test.ts`; the vulnerability report link in `SECURITY.md`. The VSIX was rebuilt and the checks in section B ran again.

## D. Before the first commit

- [ ] **Git email.** Every commit records your Git name and email, and both are public in a public repository. To keep your address private, use the noreply address from GitHub **Settings → Emails**: `git config user.email "<id>+<username>@users.noreply.github.com"`.
- [ ] First commit: `git add -A` and `git commit`. `.gitignore` already leaves out build output, `node_modules`, `.vscode-test` and `.vsix` files. The `.github/modernize/` folder belongs to another tool and ignores itself.

## E. GitHub

- [ ] Create an empty repository (no README or license; the project has both). Then push: `git branch -M main`, `git remote add origin <url>`, `git push -u origin main`.
- [ ] Open the **Actions** tab. Wait until **CI** is green on Windows, macOS and Linux. This is the first run on GitHub.
- [ ] Optional: in the repository's security settings, turn on **Private vulnerability reporting**. `SECURITY.md` points people to it.

## F. Marketplace

- [ ] On the publisher page, open **Trusted Publishing** and create a policy:
  - Repository owner: your GitHub user or organisation
  - Repository: the repository name
  - Workflow: `release.yml`
  - Environment: leave empty
- [ ] In GitHub **Settings → Secrets and variables → Actions → Variables**, add `PUBLISH_TO_MARKETPLACE` with the value `true`. Without it, the release workflow builds and attaches the VSIX but does not publish.

## G. Release

- [ ] Confirm the CHANGELOG entry, then tag and push: `git tag v0.1.0` and `git push origin v0.1.0`.
- [ ] The **Release** workflow:
  - checks that the tag matches `package.json`;
  - runs all checks and the Linux integration tests;
  - packages the VSIX and creates a GitHub release with it attached;
  - publishes to the Marketplace with OIDC, so no token is stored.
- [ ] On the Marketplace page, check that:
  - the Preview badge is shown;
  - the README, icon and links look right;
  - the extension installs into a clean VS Code profile, and **API Inspector: Show Logs** shows no errors.

Good to know:

- A published version number cannot be used again. To fix a mistake, publish 0.1.1.
- To withdraw a release, unpublish it on the publisher page. Do not try to replace it.
- Remove `"preview": true` when the extension is stable, for example at 1.0.

## After the release (optional)

- Publish to Open VSX (<https://open-vsx.org>) for editors built on VS Code's open-source code.
- Dependabot opens weekly npm updates and monthly GitHub Actions updates. Packaging regenerates `THIRD_PARTY_NOTICES.md`, so the VSIX stays correct. Commit the regenerated file when it changes.
