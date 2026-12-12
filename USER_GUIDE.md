# User Guide

This guide covers every feature of API Response Inspector 0.1.1, a Preview Release (the README lists its known limitations). Commands are listed under **API Inspector:** in the Command Palette (`Ctrl+Shift+P`, or `Cmd+Shift+P` on macOS). Most commands are also in the context menus of the sidebar views.

- [1. The sidebar](#1-the-sidebar)
- [2. Building a request](#2-building-a-request)
- [3. Authentication](#3-authentication)
- [4. Reading the response](#4-reading-the-response)
- [5. Environments and variables](#5-environments-and-variables)
- [6. Collections, templates and history](#6-collections-templates-and-history)
- [7. Diff and regression baselines](#7-diff-and-regression-baselines)
- [8. JSON Schema validation](#8-json-schema-validation)
- [9. TypeScript types](#9-typescript-types)
- [10. Performance timing](#10-performance-timing)
- [11. OpenAPI](#11-openapi)
- [12. Tests, extraction and chaining](#12-tests-extraction-and-chaining)
- [13. Scripts](#13-scripts)
- [14. Collection runner and reports](#14-collection-runner-and-reports)
- [15. Health monitors](#15-health-monitors)
- [16. Import and export](#16-import-and-export)
- [17. TLS, proxies and certificates](#17-tls-proxies-and-certificates)
- [18. Troubleshooting](#18-troubleshooting)

## 1. The sidebar

The **API Inspector** activity bar icon opens five views:

| View | Contains |
|---|---|
| Collections | Your saved requests, in collections and folders. Drag items to reorder or move them. |
| History | Every request you sent, newest first, with status and time. |
| Environments | Globals and your environments, with their base URL and variables. The active environment is marked. |
| OpenAPI | Imported specs, with endpoints grouped by tag. |
| Monitors | Health monitors and their current state. |

The status bar shows the active environment. Click it to switch. When the environment name contains "prod", the status bar item uses a warning background so you notice before you send.

## 2. Building a request

Run **New Request** (`Ctrl+Alt+Shift+N`, or `Cmd+Alt+Shift+N` on macOS) or click **+** in the Collections view. A request opens in its own editor tab, with the request on one side and the response on the other. Use the **⋯** menu to put the response below or to the right. Drag the divider or focus it and use the arrow keys to resize.

**URL and method.** Choose the method, type the URL and press `Ctrl+Enter` (`Cmd+Enter` on macOS) or click **Send**. Press `Ctrl+L` (`Cmd+L`) to jump to the URL. If you leave out the scheme, `https://` is added (`http://` for `localhost` and private network addresses), and the response notes it. Only `http` and `https` are supported.

**Params.** Query parameters typed in the URL appear in the Params tab, and edits in the tab update the URL. Untick a row to leave it out without deleting it.

**Headers.** Header names are suggested as you type. **Bulk Edit** switches to a `Name: value` text format, one header per line; lines starting with `//` are disabled rows. A ⚠ next to a value means it looks like a credential typed in plain text. It will be redacted in history and exports. Store it as a secret instead (see [Authentication](#3-authentication) or [Environments](#5-environments-and-variables)).

**Body.** Choose a body type:

| Type | Notes |
|---|---|
| JSON | Validated as you type (variables are allowed). **Format** pretty-prints it. Sets `Content-Type: application/json` unless you set it yourself. |
| Text, XML | Sent as-is with a matching content type. |
| Form URL-encoded | Key/value rows. |
| Multipart | Text fields and files. **Add file** opens a file picker; the file is read when the request is sent. |

Switching body type keeps what still fits: text stays when you move between JSON, text and XML, and rows stay when you move between URL-encoded and multipart.

**Settings.** Per-request timeout (`0` means no limit), whether to follow redirects and how many, and whether to verify TLS certificates. See [TLS](#17-tls-proxies-and-certificates) before turning verification off.

**Saving.** `Ctrl+S` (`Cmd+S`) saves the request. A new request asks which collection to save to. A dot in the tab title means there are unsaved changes. Unsaved drafts survive a window reload.

**Cancel.** Press `Esc` or click **Cancel** while a request runs.

## 3. Authentication

The Auth tab offers:

| Type | What is sent |
|---|---|
| Inherit | The auth of the parent folder or collection. New requests in a collection use this by default. |
| None | Nothing. |
| Bearer token | `Authorization: <prefix> <token>`. The prefix defaults to `Bearer`. |
| Basic | `Authorization: Basic <base64(username:password)>`. |
| API key | A header or query parameter with the name you choose. |
| Custom headers | Any number of named headers whose values are secret. |

Secret values (token, password, API key, custom header values) are entered with **Set…**, which opens a password input box. They go straight to VS Code SecretStorage and never appear in the editor, in collection files, history, logs or exports. The editor only shows whether a value is set. A secret may be a variable reference such as `{{apiToken}}`; that reference is shown as-is.

To set auth for a whole collection or folder, right-click it and choose **Edit Auth…**.

## 4. Reading the response

The status line shows status code, time, size and the content type. The action buttons copy the body, open it in a VS Code editor, or save it to a file.

| Tab | Contents |
|---|---|
| Body | **Pretty**: formatted and highlighted. **Raw**: exactly as received. **Tree**: collapsible JSON tree. **Preview**: HTML in a sandboxed frame (no scripts) or an image. Binary content shows type and size. |
| Headers | Response headers, and the redirect chain if there was one. |
| Cookies | Cookies set by the response, with their attributes. |
| Timing | The phase waterfall and the response-time trend (see [Performance](#10-performance-timing)). |
| Tests | Assertion results, script tests and script console output. |
| Validation | JSON Schema and OpenAPI contract errors, each with its JSON path. |
| Types | Generated TypeScript types. |
| Diff | Comparison with the baseline or a history entry. |
| History | Earlier responses to this request. |
| Request | The request as it was actually sent, after variables were substituted. Secrets are masked. |

**Searching.** Focus the body and press `Ctrl+F` (`Cmd+F`). Toggle match case and regular expressions. In the search box, `Enter` and `Shift+Enter` move between matches and `Esc` clears it.

**JSON tree.** Arrow keys move and expand or collapse, `Enter` or `Space` toggles a node, and `Home`, `End`, `Page Up` and `Page Down` jump. **Expand all** and **Collapse all** are in the toolbar. Type in the filter box to find matching keys and values. `Ctrl+C` (`Cmd+C`) copies the selected value and `Ctrl+Shift+C` (`Cmd+Shift+C`) copies its JSON path, such as `$.data.items[0].id`.

**Large responses.** The viewer only renders visible lines, so multi-megabyte responses scroll smoothly. Above 3 MB, syntax highlighting is turned off. Responses larger than `apiInspector.request.maxResponseSizeMB` are truncated, and the response says so.

**Notices.** If the URL or headers contained a `{{variable}}` that no environment defines, the response pane lists it. Security warnings, such as an HTTPS-to-HTTP redirect that dropped credentials, appear there too.

## 5. Environments and variables

**Create an environment.** Run **Create Environment…** and pick Development, Testing, Staging, Production or a custom name. Enter a base URL (optional), then use it in requests as `{{baseUrl}}`.

**Variables.** Right-click an environment and choose **Add Variable…**. You choose whether the value is plain or secret; for names such as `token` or `password`, secret is suggested. Secret values live in SecretStorage, and the tree shows them masked. **Toggle Secret Storage** moves a value between the two kinds; making a secret plain asks for confirmation. Untick a variable to disable it without deleting it.

**Switching.** Click the environment in the status bar, use `Ctrl+Alt+Shift+E` (`Cmd+Alt+Shift+E`), or right-click an environment and choose **Set as Active Environment**.

**Where variables come from.** When a name is defined in several places, the first match wins:

1. Run variables (set during a collection run)
2. Runtime variables (set by scripts or extractions; cleared when VS Code restarts)
3. The active environment, including its base URL
4. The collection's variables (right-click a collection, **Edit Collection Variables…**)
5. Globals

**Dynamic variables** are always available:

| Variable | Value |
|---|---|
| `{{$guid}}`, `{{$uuid}}` | A random UUID v4 |
| `{{$timestamp}}` | Unix time in seconds |
| `{{$timestampMs}}` | Unix time in milliseconds |
| `{{$isoTimestamp}}` | Current time in ISO 8601 |
| `{{$randomInt}}` | A random integer from 0 to 1000 |
| `{{$randomBoolean}}` | `true` or `false` |

Typing `{{` in the URL, a header or the body opens a completion list. Unknown variables are underlined.

## 6. Collections, templates and history

**Collections and folders.** Create them with **New Collection** and **New Folder**. Right-click any item to rename, duplicate, delete, or edit its description. Duplicating copies the stored secrets too. Deleting asks for confirmation and removes the item's secrets, baselines and monitors.

**Templates.** Save any request as a template from its **⋯** menu or the context menu. **New Request from Template…** (`Ctrl+Alt+Shift+T`, or `Cmd+Alt+Shift+T`) starts a request from one. Values stored in SecretStorage are not copied into templates, so set the auth values again in a request made from a template.

**History.** Every sent request is recorded, up to `apiInspector.history.maxEntries`. Click an entry to reopen the request and its response. Response bodies are kept when `apiInspector.history.saveResponseBodies` is on and the body is under `apiInspector.history.maxStoredBodyKB`. Sensitive header values are redacted before they are stored. **Save to Collection…** turns a history entry into a saved request.

To compare two history entries, right-click the first and choose **Select for Compare**, then right-click the second and choose **Compare with Selected**.

## 7. Diff and regression baselines

In the **Diff** tab, click **Save as Baseline** to remember the current response for this request. Every later response is compared with it:

- **Added**, **removed** and **changed** values, each with its JSON path.
- **Type changed**, for example a number that became a string.
- **Array length** changes.

**Side-by-Side** opens both bodies in VS Code's diff editor. You can also compare with any earlier response from the Diff tab's history list.

When you compare two history entries, the comparison view has two options. **Match array items by key** (for example `id`) pairs array items by that property instead of by position, so a reordered list is not reported as changed. **Ignore paths** skips values that change on every call, such as timestamps. A path ignores itself and everything below it; for example, `$.meta` also ignores `$.meta.requestId`.

## 8. JSON Schema validation

In the request's **Schema** tab, choose a schema, **Import…** one from a file, or **Generate from Response…** to infer one from the last JSON response. Inferred schemas mark properties present in every array item as required and detect formats such as `date-time`, `email` and `uri`.

Every response is then validated and the errors appear in the **Validation** tab, for example:

```
$.items[2].price   must be number
$.owner            must have required property 'id'
```

To make a validation failure fail the request's tests, add the assertion **Schema · is valid** in the Tests tab.

## 9. TypeScript types

The **Types** tab generates TypeScript from the JSON response. Nested objects become their own named types, and a property missing from some items of an array becomes optional (`name?:`). Options:

- **Root**: the name of the top-level type.
- **interface** or **type** declarations.
- **Enum hints**: string fields with a few repeated values are suggested as enums, either as a comment next to the field or as a union such as `'active' | 'disabled'`. They can also be turned off.
- **export** and **readonly** modifiers.
 **Copy**, **Open in Editor** or **Save…** the result.

## 10. Performance timing

The **Timing** tab shows the phases of the request, measured from real socket events:

| Phase | Measured from |
|---|---|
| DNS lookup | the socket's `lookup` event |
| TCP connect | `connect` |
| TLS handshake | `secureConnect` (HTTPS only) |
| Time to first byte | the first response byte after the request was sent |
| Download | first byte to last byte |

Each request uses a fresh connection, so every phase really happens. When a phase cannot be observed, it is shown as **not measured** with the reason, never estimated. For example, DNS is not measured when the host is an IP address or when VS Code's proxy is in use. If there were redirects, the phases describe the final request and the total includes the redirects.

Below the waterfall, a chart shows recent response times for the same request with the median and p95. Hover over or use the arrow keys on the chart to read each point. You get a warning when a response is slower than `apiInspector.performance.slowResponseThresholdMs`, or `apiInspector.performance.regressionFactor` times slower than the recent median.

## 11. OpenAPI

**Import.** Run **Import OpenAPI Spec…** and choose a JSON or YAML file (OpenAPI 3.0 or 3.1). If the spec lists servers, pick one; you can change it later with **Choose Server URL…**. Importing the same file again updates the existing spec.

**Browse.** Endpoints appear under the spec, grouped by tag. **View Endpoint Documentation** shows parameters, request body and responses with their schemas.

**Create requests.** **Create Request from Endpoint** builds a request with path and query parameters, headers and an example body taken from the schema. **Generate Collection from Spec** builds a whole collection with one folder per tag and a `baseUrl` collection variable.

**Contract validation.** Responses to requests created from a spec are checked against their operation: is the status code documented, does the content type match, and does the body match the schema? Results appear in the **Validation** tab.

**Breaking changes.** **Detect Breaking Changes…** compares two versions of a spec (an imported one or a file). The report lists breaking changes first, such as a removed operation or success response, a new required parameter or property, a changed type, or newly required authentication. Warnings and additions follow. **Copy as Markdown** or **Save…** the report.

Limitations: Swagger 2.0 is not supported (convert it to 3.x first, for example with swagger2openapi), and `$ref`s that point to other files are not followed.

## 12. Tests, extraction and chaining

**Assertions.** In the **Tests** tab, **Add assertion** and choose a source, an operator and an expected value:

| Source | Property | Example |
|---|---|---|
| Status | | equals `200` |
| Response time | | less than `500` (ms) |
| Header | header name | `content-type` contains `json` |
| JSON path | path | `$.items.length` greater than `0` |
| Body | | contains `"ok"` |
| Content type | | matches `^application/json` |
| Size | | less than `10000` (bytes) |
| Schema | | is valid |

Operators: equals, not equals, contains, not contains, less/greater than (or equal), exists, not exists, matches (regular expression), is type (`string`, `number`, `boolean`, `object`, `array`, `null`) and is valid. Expected values may contain variables. Results appear in the response's **Tests** tab.

**JSON paths** support `$`, `.name`, `['any name']`, `[0]`, `[-1]` (from the end), `[*]` and `.*` (wildcards), `..name` (recursive) and `.length`.

**Extraction.** **Add extraction** stores part of a response in a variable: a JSON path, a header, the status code, or the first capture group of a regular expression on the body. Choose the scope: the active environment, globals, or runtime.

**Chaining.** Extract a value in one request and use it in the next. For example, a login request extracts `$.token` into `token`, and later requests use Bearer auth with the token `{{token}}`. In the collection runner, requests run in order, so a chain runs end to end.

## 13. Scripts

Pre-request and post-response scripts are JavaScript, in the request's **Scripts** tab.

```js
// Pre-request
ai.request.headers.set('X-Request-Id', String(Date.now()));
ai.variables.set('startedAt', new Date().toISOString(), 'runtime');
```

```js
// Post-response
ai.test('status is 200', () => {
  ai.expect(ai.response.status).toBe(200);
});
const body = ai.response.json();
if (body.token) ai.variables.set('token', body.token);
```

**API**

| Member | |
|---|---|
| `ai.request.method`, `url`, `body` | Readable; writable in pre-request scripts |
| `ai.request.headers.get(name)`, `has(name)`, `list()`, `toObject()` | Read headers |
| `ai.request.headers.set(name, value)`, `remove(name)` | Pre-request only |
| `ai.response.status`, `statusText`, `time`, `size` | Post-response only |
| `ai.response.text()`, `json()`, `headers.get(name)` | Post-response only |
| `ai.variables.get(name)`, `has(name)` | Read resolved variables |
| `ai.variables.set(name, value, scope?)` | Scope: `'environment'` (default), `'globals'` or `'runtime'` |
| `ai.test(name, fn)` | Records a passing or failing test |
| `ai.expect(value)` | `toBe`, `toEqual`, `toContain`, `toMatch`, `toBeGreaterThan(OrEqual)`, `toBeLessThan(OrEqual)`, `toHaveProperty`, `toHaveLength`, `toBeType`, `toBeTruthy`, `toBeFalsy`, `toBeDefined`, `toBeNull`, and `.not` before any of them |
| `console.log(...)` | Output appears in the Tests tab |

**Safety.** Scripts run in QuickJS compiled to WebAssembly. They have no network, file system, Node.js or VS Code access; data goes in and out as JSON only. Memory is capped at 32 MB and a script is stopped after `apiInspector.scripts.timeoutMs`.

**Consent.** Scripts run only when all of these are true:
- the workspace is trusted;
- `apiInspector.scripts.enabled` is on;
- you approved this exact script. The first time a script would run, you are asked. Approval is remembered by a hash of the script, so any edit, or the same script arriving in an imported collection, asks again.

If you decline, the request is sent without the script. Health monitors never ask; they skip unapproved scripts. **Revoke All Script Permissions** forgets every approval.

## 14. Collection runner and reports

Right-click a collection or folder and choose **Run Requests…**. Choose which requests to include, then set:

- **Iterations**: how many times to run the whole set.
- **Delay between requests** in milliseconds.
- **Stop at the first failure**.
- **Save extracted variables to the environment**: when off, values extracted into the environment or globals are used only during the run.

Results show each request's status, time and assertion results, with a progress bar and an **Only failures** filter. **HTML Report…** saves a self-contained HTML report with no external resources. A single response can be exported the same way from the request's **⋯** menu (**Export Response Report…**).

## 15. Health monitors

A monitor sends one saved request on an interval and records the result. Create one with **Create Monitor…**, from the Monitors view, or from a request's **⋯** menu. Choose the interval (at least 10 seconds) and a slow threshold.

A check passes when there is no network error, the status is below 400 and every assertion passes. A 4xx status also passes when the request has a status assertion that accepts it; a 5xx never does. The monitor is **up** when the last check passed, **degraded** when it passed but was slower than the threshold, and **down** when it failed. You get a notification when a monitor goes down and when it recovers.

**Open Monitor Dashboard** shows each monitor's state, uptime, median and p95 latency, a latency chart and recent failures. Checks never overlap: if a check is still running when the next one is due, the next one waits.

Monitors run only while VS Code is open, and their check results are kept in memory. Turn on `apiInspector.monitors.resumeOnStartup` to restart monitors that were running when VS Code closed.

## 16. Import and export

**Collections.** **Export Collection…** writes a JSON file. Before saving, a dialog lists every value that will be replaced with `[REDACTED]`: hand-typed `Authorization` and `Cookie` headers, API key parameters, password fields and similar. Values stored in SecretStorage are never part of a collection. **Import Collection…** accepts this extension's format and Postman Collection v2.0/v2.1 files. Credentials found in an imported Postman file are moved into SecretStorage instead of being kept in the collection, and anything that could not be converted is listed in the log.

**Environments.** **Export Environments…** writes names, base URLs and plain variables. Secret variables are exported with empty values, and you are told which ones were left out. **Import Environments…** adds them back. Set the secret values again after importing. It also accepts Postman environment exports: values marked secret in Postman, and values whose names look sensitive, are moved into SecretStorage.

## 17. TLS, proxies and certificates

Certificate verification is on for every request. There is no setting to turn it off globally.

**Private or self-signed CA.** Add the CA's PEM file path to `apiInspector.tls.extraCaCertificates`. It is a machine setting, so a workspace cannot change it. The files are checked at startup and when the setting changes, and you are told if one cannot be read.

**Turning verification off for one request.** In the request's Settings tab, untick **Verify TLS certificates**. The request shows a warning, and its history entry records that it was sent without verification. Use this only for local development servers.

**Certificate errors** are explained in the response, with steps to fix them. Examples are a self-signed certificate, an expired or not-yet-valid certificate, a hostname that does not match, an unknown issuer and a revoked certificate.

**Proxies.** Requests go through VS Code's proxy support, so the `http.proxy` setting and system proxy apply.

## 18. Troubleshooting

| Problem | What to do |
|---|---|
| "… is not a valid URL" or "Protocol … is not supported" | Use an `http` or `https` URL without spaces. Variables in it must resolve to such a URL. |
| "Unresolved variable(s) in URL" | Define the variable in the active environment, or switch environments. See the precedence list in [section 5](#5-environments-and-variables). Unresolved variables in headers or the body do not stop the request; the response pane lists them. |
| A script did not run | The workspace must be trusted, `apiInspector.scripts.enabled` must be on, and the script must be approved. The Tests tab's log says why it was skipped. |
| Timing shows "not measured" | That phase was not observable for this request; the reason is next to it. |
| A data file was damaged | It is moved aside as `<name>.corrupt-<timestamp>` in the extension's storage folder, and the log says so. Nothing is silently overwritten. |
| Anything else | **API Inspector: Show Logs** opens the log. Secrets are never written to it. |
