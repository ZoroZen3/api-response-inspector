# Security

## Reporting a vulnerability

Please report vulnerabilities privately, not in a public issue. Use the repository's **Security → Report a vulnerability** form (GitHub private vulnerability reporting): <https://github.com/ZoroZen3/api-response-inspector/security/advisories/new>.

Include the extension version, the VS Code version and operating system, the steps to reproduce, and what an attacker could achieve. You will get an acknowledgement within 7 days. Fixes for confirmed issues are released as soon as they are ready, and the advisory credits you unless you prefer otherwise.

## Supported versions

Only the latest released version receives security fixes.

## Security model

API Response Inspector sends HTTP requests that you write, to servers that you choose. It protects the credentials you give it, and it limits what imported or shared content can do on your machine.

### Credentials

- Auth secrets (tokens, passwords, API key values, custom auth header values) and secret environment variables are stored in VS Code **SecretStorage**. VS Code encrypts them with the operating system's credential store: Keychain on macOS, Credential Manager on Windows, and libsecret or kwallet on Linux.
- Secret values never reach the webview. The request editor only learns whether a value is set and shows a mask. Values are entered in a native VS Code password box.
- Collection files, environment files, history, templates and logs never contain values from SecretStorage.
- Values typed directly into sensitive headers, query parameters and form fields are redacted in **history, logs, exports and HTML reports**. A field counts as sensitive when it is a well-known credential header (`Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key` and similar), or when its name contains *token*, *secret*, *password*, *api-key*, *credential*, *session*, *signature* or *private*. Query parameters named `key`, `sig` or `code`, and `user:password@` in URLs, are redacted too. Every secret value used by a request (four characters or longer) is also masked wherever it appears in the log, in history and in the "Request" view, even inside a URL or body. A value that is only a `{{variable}}` reference is kept, because it contains no secret.
- HTML reports are made to be shared, so a response report also hides sensitive response headers such as `Set-Cookie`, and any secret value the server echoed back.
- Before an export is saved, a dialog lists every value that will be replaced with `[REDACTED]`. Exported environments contain no secret values, and you are told which ones were left out.
- Credentials found in an imported Postman collection are moved into SecretStorage instead of being kept in the collection.
- Duplicating a request, folder or collection copies its secrets. Deleting removes them.

### Network

- **TLS verification is always on.** There is no global switch to turn it off. You can turn it off for one request in its Settings tab. The request then shows a warning, and its history entry records that it was sent without verification.
- Private or corporate CAs can be trusted with `apiInspector.tls.extraCaCertificates`. This is a machine-scoped setting, so a workspace's `.vscode/settings.json` cannot add a CA.
- **Redirects** are followed one hop at a time. A redirect to a different origin (scheme, host or port) removes credential headers: sensitive names such as `Authorization`, `Proxy-Authorization`, `Cookie` and `X-API-Key`, every header set by the Auth tab whatever its name (for example `Ocp-Apim-Subscription-Key`), and every header whose value contains a secret. A redirect from HTTPS to HTTP removes them too and adds a warning. The number of redirects is limited.
- URLs are validated before sending, and only `http` and `https` are allowed.
- Response size is capped (`apiInspector.request.maxResponseSizeMB`), and compressed responses are decompressed with the same cap, to protect against decompression bombs.
- The extension makes no network requests of its own. There is **no telemetry** and no update check, and no data is collected.

### Scripts

Pre-request and post-response scripts are the only place where content from a collection is executed. A collection can come from someone else, so scripts are restricted:

- They run in **QuickJS compiled to WebAssembly**, not in Node.js. Node's `vm` module is not a security boundary, so it is not used.
- Inside the sandbox there is no `require`, no network, no file system, no timers, and no access to VS Code or the extension host. The only bridge is the documented `ai.*` API and `console.log`. Data crosses the boundary as JSON.
- Memory is capped at 32 MB, the stack is limited, and an interrupt handler stops a script after `apiInspector.scripts.timeoutMs`.
- Scripts run only in **trusted workspaces**, only when `apiInspector.scripts.enabled` is on, and only after **you approve the exact script**. Approval is stored as a SHA-256 hash of the script text, so any change, including the same request arriving in an imported collection, needs approval again. The approval dialog shows the script; if it is longer than 400 characters, the dialog says how much is not shown and where to read all of it.
- Health monitors run unattended and never ask for approval; they skip scripts that are not yet approved.
- **API Inspector: Revoke All Script Permissions** clears every approval.

### Webviews

- Every webview has a strict Content Security Policy: `default-src 'none'`, scripts only with a per-load nonce, and resources only from the extension's own folders.
- Every message from a webview is validated with a schema before the extension acts on it. A webview cannot read files or secrets. It can only ask the extension to do specific, validated things, such as showing a save dialog.
- HTML responses are previewed in a sandboxed `data:` frame with no scripts, no forms, no same-origin access and no referrer. Previews are limited to 2 MB.

### Storage

- Data is stored as JSON files in VS Code's global storage folder for the extension. Writes are atomic (write to a temporary file, then rename).
- A file that fails validation is moved aside as `<name>.corrupt-<timestamp>` and reported, never silently overwritten.
- Imported files are validated against a schema before anything is stored.

## Known limitations

- The machine running VS Code can read SecretStorage through VS Code. The extension does not defend against malware already running as your user.
- When you turn off TLS verification for a request, that request can be intercepted. Use it only for local development servers.
- Values typed directly into fields with non-sensitive names are not redacted. Store credentials as auth secrets or secret variables instead.
