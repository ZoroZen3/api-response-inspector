# API Response Inspector

**Inspect, compare and validate API responses directly inside VS Code.**

[![Visual Studio Marketplace version](https://vsmarketplacebadges.dev/version-short/Zen.api-response-inspector.svg)](https://marketplace.visualstudio.com/items?itemName=Zen.api-response-inspector)
[![CI](https://github.com/ZoroZen3/api-response-inspector/actions/workflows/ci.yml/badge.svg)](https://github.com/ZoroZen3/api-response-inspector/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Send HTTP requests, then diff each response against a saved baseline, validate it against a JSON Schema or an OpenAPI 3.0/3.1 contract, and generate TypeScript types from it. Timing shows only the phases that could actually be measured.

Everything runs locally: no account, no cloud sync and no telemetry.

![A response compared with its saved baseline: added, removed and changed values with their JSON paths](docs/images/hero.gif)

> **Preview release.** Every feature described here works and is covered by tests, but this is an early version. Behaviour may still change before 1.0, and each change will be listed in the [changelog](CHANGELOG.md). Read **Known limitations** below before relying on it.

## Why API Response Inspector

- **Compare responses.** Save a response as a baseline. Every later response shows what was added, removed or changed, including type changes and array lengths, each with its JSON path.
- **Validate against a contract.** Check responses against a JSON Schema, or against an OpenAPI 3.0/3.1 spec for status code, content type and body. Compare two versions of a spec to find breaking changes.
- **Generate TypeScript types** from any JSON response.
- **Trust the timing.** DNS, TCP, TLS and time to first byte come from real socket events. A phase that can't be measured is labelled "not measured" and is never estimated.
- **Keep secrets out of files.** Tokens and passwords are stored in VS Code's SecretStorage, shown masked, and never written to collections, history, exports or reports.

## Install

- **In VS Code:** open the Extensions view (`Ctrl+Shift+X`, or `Cmd+Shift+X` on macOS), search for **API Response Inspector** and select **Install**.
- **Quick Open:** press `Ctrl+P` (`Cmd+P` on macOS), enter `ext install Zen.api-response-inspector` and press `Enter`.
- **Command line:** `code --install-extension Zen.api-response-inspector`

Requires desktop VS Code 1.90 or later on Windows, macOS or Linux. VS Code for the Web is not supported.

## Quick start

1. Select the **API Inspector** icon in the activity bar.
2. Run **API Inspector: New Request** (`Ctrl+Alt+Shift+N`, or `Cmd+Alt+Shift+N` on macOS).
3. Enter a URL, for example `https://jsonplaceholder.typicode.com/users` (a free public test API), and press `Ctrl+Enter` (`Cmd+Enter` on macOS) to send it.
4. In the response's **Diff** tab, select **Save as Baseline**. Every later response to this request is compared with it.
5. Open the **Types** tab to copy TypeScript types generated from the response.
6. Press `Ctrl+S` (`Cmd+S` on macOS) to save the request to a collection.

To use a base URL per environment, run **API Inspector: Create Environment…**, pick a preset, enter the base URL, and write requests as `{{baseUrl}}/users`.

The [user guide](USER_GUIDE.md) walks through every feature.

## Feature tour

### Compare a response with its baseline

The **Diff** tab lists every added, removed and changed value, type change and array-length change since the baseline, and **Side-by-Side** opens both bodies in VS Code's diff editor. When you compare two responses from history, you can also ignore paths that change on every call, such as timestamps, and match array items by key.

![The Diff tab listing eight differences from the baseline, each with its JSON path and before and after values](docs/images/diff.png)

### Validate against JSON Schema or OpenAPI

Attach a JSON Schema, or generate one from a response, and every response is validated. Requests created from an OpenAPI 3.0/3.1 spec are checked against its contract. Each error shows its JSON path.

![The Validation tab listing schema errors by JSON path](docs/images/validation.png)

### Generate TypeScript types

The **Types** tab turns any JSON response into interfaces or type aliases, with nested types, optional properties and suggested string-literal unions.

![TypeScript interfaces generated from a JSON response](docs/images/types.png)

### See the timing that was measured

DNS lookup, TCP connect, TLS handshake, time to first byte and download come from real socket events. A trend chart shows recent response times with the median and p95.

![The Timing tab showing DNS, TCP, TLS, time to first byte and download phases](docs/images/timing.png)

### Run collections and export reports

The collection runner runs requests with their assertions, iterations and an optional delay, and exports the results as an HTML or JSON report.

![The collection runner showing passed and failed assertions for each request](docs/images/runner.png)

## All features

**Request builder**
- GET, POST, PUT, PATCH, DELETE, HEAD and OPTIONS.
- Query parameters stay in sync with the URL. Headers have suggestions and a bulk-edit mode.
- Bodies: JSON (with formatting and validation), text, XML, URL-encoded forms and multipart with files.
- Per-request timeout, redirect limit and cancellation (Esc).
- `{{variable}}` completion and highlighting in the URL, headers and body.

**Authentication**
- None, Bearer token, Basic, API key (header or query) and custom headers.
- Auth can be set on a collection or folder and inherited by its requests.
- Secret values are stored in VS Code SecretStorage. They are shown masked and never written to collection files, history or exports.

**Response inspector**
- Status, time, size and headers, including the redirect chain and cookies.
- Pretty and raw views for JSON, HTML, XML and text. HTML preview runs in a sandboxed frame. Images get a preview; other binary content gets metadata.
- Collapsible JSON tree with filtering and keyboard navigation. Copy a value or its JSON path.
- Search with match case and regular expressions. Large responses stay responsive because the viewer is virtualised.

**Response diff**
- Save a response as the regression baseline, then see added, removed and changed values, type changes and array-length changes with their JSON paths.
- Compare any two history entries.
- Open a side-by-side view in VS Code's own diff editor.

**JSON Schema**
- Import a schema or generate one from a response.
- Every response is validated, and each error is listed with its JSON path.

**TypeScript generator**
- Interfaces or type aliases from any JSON response, with nested types, optional properties and suggested string-literal unions.
- Copy, open in an editor, or save to a file.

**Environments and variables**
- Development, Testing, Staging and Production presets, or your own environments.
- Each environment has a base URL and variables. Mark a variable as secret to keep it in SecretStorage.
- Switch environments from the status bar. A production-like environment is highlighted there.
- Globals, collection variables, runtime variables, and dynamic values such as `{{$guid}}` and `{{$timestamp}}`.
- Import and export environments. Secret values are never exported.

**Collections**
- Folders, drag-and-drop ordering, duplicate, rename, delete and descriptions.
- Request templates.
- Import and export in this extension's format. Postman Collection v2.0/v2.1 files can also be imported.
- Exports replace hand-typed credentials with `[REDACTED]` and tell you exactly what was removed.

**Performance**
- DNS, TCP connect, TLS handshake, time to first byte and download, from real socket events.
- A phase that could not be measured is labelled "not measured" with the reason. It is never estimated.
- Trend chart of recent response times for the same request, with median, p95 and warnings for slow responses and regressions.

**OpenAPI 3.0 and 3.1**
- Import JSON or YAML specs and browse their endpoints with documentation.
- Create requests from endpoints, or generate a whole collection.
- Responses to generated requests are checked against the contract: status code, content type and body schema.
- Compare two versions of a spec to find breaking changes, and export the report as Markdown.

**Testing and automation**
- Assertions on status, response time, headers, JSON paths, body, content type, size and schema validity.
- Extract values from a response into variables to chain requests together.
- The collection runner has iterations, a delay between requests and stop on failure, and exports an HTML report.
- Optional pre-request and post-response scripts run in a QuickJS sandbox, only with your consent (see Security).
- Health monitors run a request on an interval and show uptime, latency trends and failures while VS Code is open.
- Request history: reopen past responses, compare two of them, or save a request to a collection.

## Coming from Postman

- **Collections:** run **API Inspector: Import Collection…** and choose a Postman Collection v2.0 or v2.1 file. Credentials found in the file are moved into SecretStorage instead of being kept in the collection.
- **Environments:** run **API Inspector: Import Environments…** and choose a Postman environment export. Values marked secret, and values whose names look sensitive, are moved into SecretStorage.
- **Not imported:** Postman scripts and unsupported auth types. The import notes list everything that was skipped. Assertions, extraction and sandboxed scripts are available in each request's **Tests** and **Scripts** tabs.

Postman is a trademark of Postman, Inc. This extension is not affiliated with Postman.

## Security

- **Secrets** (tokens, passwords, API keys, secret variables) are kept in VS Code SecretStorage, which uses the operating system's credential store. The request editor never receives them. It only knows whether a value is set.
- **Exports, history and HTML reports** never contain stored secrets. Hand-typed values in sensitive headers and parameters (`Authorization`, `Cookie`, names containing *token*, *secret*, *password* and similar) are redacted, unless the value is only a `{{variable}}` reference. Reports also hide sensitive response headers such as `Set-Cookie`.
- **TLS verification** is always on unless you turn it off for one specific request, which then shows a warning. To trust a private CA, add it to `apiInspector.tls.extraCaCertificates` instead.
- **Redirects** to another origin, and from HTTPS to HTTP, drop credential headers: `Authorization`, `Cookie`, every header set by the Auth tab, and every header that contains a secret value.
- **Scripts** run in a QuickJS WebAssembly sandbox with no network, file system or Node.js access, and with memory and time limits. They run only in trusted workspaces, and only after you approve that exact script. Editing a script requires approval again. **API Inspector: Revoke All Script Permissions** clears every approval.
- **No telemetry.** The extension sends nothing anywhere except the requests you make.

See [SECURITY.md](SECURITY.md) for the full security model and how to report a vulnerability.

## Known limitations

These are the known gaps in this preview release.

- **Desktop only.** It needs desktop VS Code 1.90 or later. It does not run in VS Code for the Web (vscode.dev, github.dev).
- **Protocols.** Requests use HTTP/1.1. HTTP/2, WebSocket, gRPC and Server-Sent Events are not supported.
- **Authentication.** Bearer, Basic, API key and custom headers are supported. There is no built-in OAuth 2.0 or OpenID Connect sign-in: paste an access token as a Bearer token instead. Digest, NTLM, AWS Signature and client certificates (mutual TLS) are not supported.
- **Cookies** from a response are shown, but they are not stored or sent with later requests. To send a cookie, add a `Cookie` header.
- **Large responses.** A body larger than `apiInspector.request.maxResponseSizeMB` (50 MB by default) is truncated, and the response shows a warning.
- **OpenAPI.** OpenAPI 2.0 (Swagger) is not supported; convert it to 3.x first. Only `$ref`s inside the same document are resolved.
- **Postman import.** Postman scripts and unsupported auth types are not imported. The import notes list everything that was skipped.
- **Timing.** Phase timings describe the final request after redirects. Through a proxy, DNS is not observable and is labelled "not measured".
- **Monitors** run only while VS Code is open, and their check results are kept in memory.
- **Scripts** are turned off in untrusted workspaces (Restricted Mode). Everything else works there.

## Keyboard shortcuts

| Action | Windows / Linux | macOS |
|---|---|---|
| New request | `Ctrl+Alt+Shift+N` | `Cmd+Alt+Shift+N` |
| New request from template | `Ctrl+Alt+Shift+T` | `Cmd+Alt+Shift+T` |
| Switch environment | `Ctrl+Alt+Shift+E` | `Cmd+Alt+Shift+E` |
| Send request (in a request tab) | `Ctrl+Enter` | `Cmd+Enter` |
| Save request | `Ctrl+S` | `Cmd+S` |
| Focus the URL | `Ctrl+L` | `Cmd+L` |
| Cancel a running request | `Esc` | `Esc` |
| Search the response body (body focused) | `Ctrl+F` | `Cmd+F` |

The first three shortcuts work anywhere in VS Code and can be changed in **Keyboard Shortcuts**. The others work inside a request tab. Tabs, menus, the JSON tree and the split-pane divider all work with the arrow keys.

## Settings

| Setting | Default | Description |
|---|---|---|
| `apiInspector.request.timeoutMs` | `30000` | Default timeout for new requests. `0` disables it. |
| `apiInspector.request.followRedirects` | `true` | Follow redirects by default for new requests. |
| `apiInspector.request.maxRedirects` | `10` | Maximum redirects to follow. |
| `apiInspector.request.maxResponseSizeMB` | `50` | Larger responses are truncated. |
| `apiInspector.request.userAgent` | `API-Response-Inspector` | User-Agent sent when a request does not set one. Empty sends none. |
| `apiInspector.tls.extraCaCertificates` | `[]` | Extra PEM CA files to trust (machine setting). |
| `apiInspector.history.maxEntries` | `200` | History size. `0` disables history. |
| `apiInspector.history.saveResponseBodies` | `true` | Store response bodies in history. |
| `apiInspector.history.maxStoredBodyKB` | `1024` | Larger bodies are not stored in history. |
| `apiInspector.performance.slowResponseThresholdMs` | `1000` | Slower responses get a warning. |
| `apiInspector.performance.regressionFactor` | `1.5` | Warn when a response is this many times slower than the recent median. |
| `apiInspector.scripts.enabled` | `true` | Allow sandboxed scripts. Each script still needs approval. |
| `apiInspector.scripts.timeoutMs` | `1000` | Stop scripts that run longer than this. |
| `apiInspector.monitors.resumeOnStartup` | `false` | Restart monitors that were running when VS Code closed. |

## Documentation

- [User guide](USER_GUIDE.md): how to use every feature.
- [Security](SECURITY.md): the security model and how to report a vulnerability.
- [Changelog](CHANGELOG.md): release notes.
- [Roadmap](ROADMAP.md): planned work. None of it is in the extension yet.
- [Architecture](ARCHITECTURE.md) and [Contributing](CONTRIBUTING.md): for contributors.

Questions, bug reports and ideas are welcome as [GitHub issues](https://github.com/ZoroZen3/api-response-inspector/issues).

## License

[MIT](LICENSE)
