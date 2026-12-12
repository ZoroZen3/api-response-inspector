# Architecture

API Response Inspector is a VS Code extension built in layers. The **core** layer has no dependency on VS Code or the UI. The **extension** layer adapts the core to VS Code: commands, tree views, storage paths, secrets and webview panels. The **webview** layer is a React application that renders the UI and talks to the extension only through a typed message protocol.

```
┌──────────────────────────────────────────────────────────────────────┐
│ Webview (React + Tailwind, browser sandbox, strict CSP)              │
│   views/  RequestView · RunnerView · CompareView · OpenApiDocView    │
│           BreakingView · MonitorView                                 │
│   components/  JsonTree · CodeEditor · KeyValueEditor · ...          │
└───────────────▲──────────────────────────────────────┬───────────────┘
                │ postMessage (shared/messages.ts,     │
                │ validated with zod on arrival)       ▼
┌──────────────────────────────────────────────────────────────────────┐
│ Extension layer (src/extension) — the only code that imports vscode │
│   panels/   RequestPanel, tool panels (runner/compare/docs/monitor)  │
│   views/    tree providers: collections, history, environments,      │
│             openapi, monitors                                        │
│   commands/ command handlers           services.ts (composition root)│
│   VscodeSecretStore · RedactingLogger · StatusBar · DiffProvider     │
└───────────────▲──────────────────────────────────────────────────────┘
                │ plain TypeScript interfaces
┌──────────────────────────────────────────────────────────────────────┐
│ Core (no vscode, no DOM) — fully unit tested with Vitest             │
│  api-client/        HTTP engine on node:http/https, timings,         │
│                     redirects, decompression, cancellation           │
│  authentication/    auth application + secret references             │
│  environments/      variable resolution + substitution               │
│  collections/       collection tree operations, import/export        │
│  response-inspector/ content detection, JSON/XML/binary analysis     │
│  response-diff/     structural JSON diff                             │
│  schema-validator/  JSON Schema inference + AJV validation           │
│  type-generator/    TypeScript interface generation                  │
│  openapi/           parse, $ref resolution, request generation,      │
│                     contract validation, breaking-change detection   │
│  performance/       timing statistics and warnings                   │
│  runner/            request executor, assertions, extractions,       │
│                     collection runner                                │
│  scripting/         QuickJS (WebAssembly) script sandbox             │
│  monitoring/        interval health monitors                         │
│  reports/           self-contained HTML reports                      │
│  storage/           JSON file repositories, SecretStore interface    │
│  shared/            models, message protocol, ids, JSON paths,       │
│                     redaction                                        │
└──────────────────────────────────────────────────────────────────────┘
```

ESLint enforces the boundary: no file under the core folders may import `vscode`, `react` or anything from `src/webview` or `src/extension`.

## Request lifecycle

1. The webview sends `sendRequest` with the draft `ApiRequest`.
2. `RequestExecutor` (core, `runner/executor.ts`, wired up by the extension layer) gathers context. This is the active environment, collection variables and auth inherited from the collection or folder. Secrets come from `SecretStore`.
3. Pre-request script (if any, and if consent was given) runs in the QuickJS sandbox. It may set variables and change the request.
4. `prepareRequest` (core) substitutes `{{variables}}`, applies auth, builds the body (JSON, text, XML, url-encoded or multipart), validates the URL and produces a `PreparedRequest`.
5. `HttpClient.execute` (core) performs the request with `node:http`/`node:https`. It records the timings, follows redirects safely, decompresses, enforces the size limit and supports cancellation through `AbortSignal`.
6. Post-processing (core): content analysis, assertions, variable extraction, JSON Schema or OpenAPI contract validation, baseline diff and performance warnings.
7. Post-response script (if any) runs in the sandbox.
8. The result is redacted and stored in history. It goes to the webview as `responseReceived`.

## Key design decisions

### HTTP engine: `node:http`/`node:https` instead of Axios or fetch
The requirements ask for real DNS, TCP connect, TLS, time-to-first-byte and download timings. They also say not to invent timings. Neither fetch (undici) nor Axios exposes these phases reliably. Node's socket events (`lookup`, `connect`, `secureConnect`) and response events do. Using them directly adds no dependency. Each request uses a fresh agent (`agent: false`), so every phase is really measured. When a phase does not happen, it is reported as `null` with a reason. This happens, for example, when the host is an IP literal and no DNS lookup takes place. The UI labels these phases "not measured".

VS Code's built-in proxy support patches `http`/`https` in the extension host, so the `http.proxy` setting is respected.

### Code editor: native `<textarea>` with a highlighting overlay instead of Monaco
The spec says to use Monaco "where appropriate". We evaluated Monaco and CodeMirror inside webviews. VS Code's webview host intercepts undo, redo, find and save keys and re-dispatches them with `document.execCommand`. That conflicts with editors that keep their own undo stacks, and it causes double-undo or lost undo. Monaco also needs web workers loaded through blob URLs, plus several MB of bundle. A textarea keeps native undo/redo, IME, spell-check and screen-reader support. A synchronised overlay provides syntax highlighting and a line-number gutter. Response bodies are shown in a virtualised read-only viewer, so multi-MB responses stay responsive.

### Side-by-side diff uses VS Code's native diff editor
A `TextDocumentContentProvider` (`api-inspector-diff:` scheme) serves pretty-printed bodies to `vscode.diff`. Users get the diff editor they already know. The webview "Diff" tab shows the structured diff (added, removed, changed, type-changed, array-length).

### Secrets never enter the webview
Auth secrets and secret environment variables are kept in VS Code `SecretStorage` under namespaced keys (see `secretKeys` in `storage/secretStore.ts`). The webview only sees `{ isSet, display }`. `display` is a mask, or the text itself only when the value is purely a `{{variable}}` reference. Values are set through a native password input box opened by the extension. So collections on disk, exports and history never contain these secrets.

Header values typed by hand that look sensitive (for example `Authorization`, `Cookie`, `X-API-Key`, or names that contain token, secret or password) are redacted in history, logs and exports. The exception is a value that is only a `{{variable}}` reference.

### Script sandbox: QuickJS compiled to WebAssembly
Node's `vm` module is not a security boundary. Scripts run in QuickJS through `quickjs-emscripten`, which has:
- no host functions except a captured `console` and the data API (`ai.*`);
- a memory limit (32 MB), a stack limit, and a wall-clock interrupt (`apiInspector.scripts.timeoutMs`);
- data passed in and out as JSON only.

Scripts run only in trusted workspaces, only when `apiInspector.scripts.enabled` is on, and only after the user approves that exact script. Approval is stored as a SHA-256 hash, so an edited or imported script needs approval again.

### Storage
Data lives in JSON files under `context.globalStorageUri`:

| Path | Content |
|---|---|
| `collections/<id>.json` | one file per collection |
| `environments.json` | environments (secret values are blank, see SecretStorage) |
| `history/index.json` + `history/bodies/<id>.json` | history metadata, plus response bodies stored separately so large bodies don't slow the index |
| `schemas/<id>.json` | JSON Schemas attached to requests |
| `specs/<id>.json` | imported OpenAPI documents (resolved) |
| `monitors.json`, `templates.json`, `baselines/<requestId>.json` | monitors, templates, regression baselines |

Writes are atomic: the file is written to a temporary name, then renamed. Corrupt files are moved aside as `*.corrupt-<timestamp>` and never silently overwritten. All files carry a `version` field for migrations.

We did not use SQLite. It needs native binaries for each platform and architecture, which complicates a cross-platform VSIX. JSON files also stay portable.

### Webview security
- Strict Content Security Policy: `default-src 'none'`. Scripts must carry a per-load nonce. Styles must carry the nonce or come from the extension's `dist` folder. Images are allowed from `data:` and the webview resource origin. Frames are allowed only from `data:`, for the HTML preview.
- The initial state is embedded as JSON in a non-executable `<script type="application/json">` element, with `<` escaped.
- `localResourceRoots` is limited to `dist/` and `media/`.
- Every message from the webview is validated with zod before the extension acts on it.
- The HTML preview of a response (up to 2 MB) is shown in a `data:` `<iframe sandbox="">` with no referrer. The sandbox blocks scripts, forms and same-origin access.

### Redirects and sensitive headers
Redirects are followed manually so each hop can be checked:
- Following a redirect to a different origin (scheme, host or port) removes headers with sensitive names (`Authorization`, `Cookie`, `Proxy-Authorization`, `X-API-Key` and similar) and the headers listed in `PreparedRequest.credentialHeaders`: those set by the auth settings, and those whose value contains a secret.
- Redirecting from HTTPS to HTTP removes sensitive headers and adds a warning.
- 303 responses, and 301/302 responses to POST, switch to GET without a body, as the HTTP specification says.
- Every hop is recorded and shown in the Timing tab.

### TLS
Certificate verification is on by default. It cannot be turned off globally. A single request may turn it off through its Settings tab. That request then shows a persistent warning, and history records that it was sent insecurely. Certificate errors map to clear messages (expired, self-signed, hostname mismatch, unknown CA), each with remediation steps. The machine-scoped `apiInspector.tls.extraCaCertificates` setting lets you trust corporate or development CAs without turning verification off.

## Module reference

| Module | Responsibility | Main exports |
|---|---|---|
| `shared/` | Models, protocol, helpers | `models.ts`, `messages.ts`, `jsonPath.ts`, `redaction.ts`, `ids.ts` |
| `api-client/` | HTTP engine | `HttpClient`, `prepareRequest`, `validateUrl`, `RequestError` |
| `authentication/` | Auth application | `applyAuth`, `resolveEffectiveAuth`, `authSecretFields` |
| `environments/` | Variables | `VariableResolver` (`get`, `sourceOf`, `substitute`), `findVariables`, `DYNAMIC_VARIABLES` |
| `collections/` | Tree ops and portability | `findItem`, `insertItem`, `moveItem`, `duplicateItem`, `exportCollection`, `importCollection` |
| `response-inspector/` | Body analysis | `analyzeBody`, `parseJsonWithLocation`, `prettyMarkup`, `sniffBinary`, `parseSetCookie` |
| `response-diff/` | Structural diff | `diffJson` |
| `schema-validator/` | Schemas | `inferSchema`, `SchemaValidator` |
| `type-generator/` | TS generation | `generateTypeScript` |
| `openapi/` | OpenAPI 3.x | `parseOpenApi`, `listOperations`, `requestFromOperation`, `validateAgainstOperation`, `detectBreakingChanges` |
| `performance/` | Timing stats | `analyzePerformance`, `computeStats` |
| `runner/` | Execution, tests and chaining | `RequestExecutor`, `evaluateAssertions`, `applyExtractions`, `CollectionRunner` |
| `scripting/` | Sandbox | `ScriptSandbox` |
| `monitoring/` | Monitors | `MonitorScheduler` |
| `reports/` | HTML reports | `renderRunReport`, `renderResponseReport` |
| `storage/` | Persistence | `JsonFileStore`, repositories, `HistoryRepository`, `SecretStore`, `secretKeys` |

## Testing strategy

- **Unit tests (Vitest)** cover the core. HTTP tests run against a real local `node:http` server, and a raw `net` server for malformed responses. This is closer to production than mocking the network layer. Scenarios: 2xx, 4xx, 5xx, redirects, timeouts, cancellation, network failures, invalid JSON, empty and large bodies, compression, malformed headers and TLS errors (self-signed test certificate fixture).
- **Webview logic tests (Vitest, Node environment)** cover the pure logic behind the UI: the highlighting tokenizers, search, JSON tree flattening, chart geometry, bulk header editing, `{{variable}}` completion and body conversion. React components are kept thin over these functions, so no DOM emulator is needed.
- **Integration tests (`@vscode/test-cli`)** run inside a real VS Code instance (`npm run test:integration`). They check activation, that every command in `package.json` has a handler, that the request panel and monitor dashboard open, and that the sidebar views exist.

## Build

`scripts/build.mjs` uses esbuild to produce:
- `dist/extension.js`: CommonJS for Node, with `vscode` external. All runtime dependencies are bundled, so the VSIX ships no `node_modules`.
- `dist/webview.js`: an IIFE for the browser.
- `dist/webview.css`: built by the Tailwind CLI from `src/webview/styles.css`. Theme tokens map to VS Code CSS variables, so light, dark and high-contrast themes work automatically.
