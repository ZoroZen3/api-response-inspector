# API Response Inspector

Send HTTP requests and understand the responses without leaving VS Code. You can diff a response against a baseline, validate it against a JSON Schema or an OpenAPI contract, generate TypeScript types from it, and see the timing phases that could actually be measured.

API Response Inspector runs locally. It has no account, no cloud sync and no telemetry.

> **Preview Release (0.1.0).** Every feature described here works and is covered by tests, but this is an early version. Behaviour may still change before 1.0, and each change will be listed in the changelog. Read **Known limitations** below before relying on it.

## Features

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

## Getting started

1. Open the **API Inspector** view in the activity bar.
2. Run **API Inspector: New Request** (`Ctrl+Alt+Shift+N`, or `Cmd+Alt+Shift+N` on macOS).
3. Enter a URL and press `Ctrl+Enter` (`Cmd+Enter` on macOS) to send it.
4. Press `Ctrl+S` (`Cmd+S` on macOS) to save the request to a collection.

To use a base URL per environment, run **API Inspector: Create Environment…**, pick a preset, enter the base URL, and write requests as `{{baseUrl}}/users`.

The complete walkthrough is in `USER_GUIDE.md`, which ships with the extension.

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

## Security

- **Secrets** (tokens, passwords, API keys, secret variables) are kept in VS Code SecretStorage, which uses the operating system's credential store. The request editor never receives them. It only knows whether a value is set.
- **Exports, history and HTML reports** never contain stored secrets. Hand-typed values in sensitive headers and parameters (`Authorization`, `Cookie`, names containing *token*, *secret*, *password* and similar) are redacted, unless the value is only a `{{variable}}` reference. Reports also hide sensitive response headers such as `Set-Cookie`.
- **TLS verification** is always on unless you turn it off for one specific request, which then shows a warning. To trust a private CA, add it to `apiInspector.tls.extraCaCertificates` instead.
- **Redirects** to another origin, and from HTTPS to HTTP, drop credential headers: `Authorization`, `Cookie`, every header set by the Auth tab, and every header that contains a secret value.
- **Scripts** run in a QuickJS WebAssembly sandbox with no network, file system or Node.js access, and with memory and time limits. They run only in trusted workspaces, and only after you approve that exact script. Editing a script requires approval again. **API Inspector: Revoke All Script Permissions** clears every approval.
- **No telemetry.** The extension sends nothing anywhere except the requests you make.

See `SECURITY.md` for the full security model and how to report a vulnerability.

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

## Documentation

These files are in the repository and in the installed extension:
- `USER_GUIDE.md`: how to use every feature.
- `SECURITY.md`: the security model and how to report vulnerabilities.
- `CHANGELOG.md`: release notes.

In the repository only: `ARCHITECTURE.md`, `CONTRIBUTING.md` and `ROADMAP.md`.

## License

MIT
