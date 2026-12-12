# Changelog

All notable changes to this extension are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

## 0.1.1

Documentation and Marketplace listing update. The extension's code and behaviour are unchanged from 0.1.0.

### Changed

- **Marketplace listing**: new title ("API Response Inspector: REST Client & API Testing") and description. Categories are now Testing and Other; the inaccurate Debuggers and Programming Languages categories were removed.
- **Keywords**: all 30 now describe supported features. "swagger" was removed, because OpenAPI 2.0 (Swagger) is not supported.
- **README**: install instructions, a quick start, a feature tour with screenshots, a "Coming from Postman" section and clickable links to the documentation.
- **User guide**: mentions that Postman environment exports can be imported, which 0.1.0 already supported.

## 0.1.0

First release, published as a Preview Release. The README lists the known limitations.

### Added

- **Request builder**: all common HTTP methods; query parameters kept in sync with the URL; headers with suggestions and bulk edit; JSON, text, XML, URL-encoded and multipart bodies; per-request timeout, redirect and TLS settings; cancellation.
- **Authentication**: Bearer, Basic, API key (header or query) and custom headers, inherited from collections and folders. Secret values are kept in VS Code SecretStorage.
- **Response inspector**: pretty, raw, tree and preview views; virtualised viewer for large bodies; search with regular expressions; headers, redirect chain and cookies; copy, open in an editor, or save the body.
- **Response diff** against a saved baseline or a history entry: added, removed, changed, type-changed and array-length differences with JSON paths. Side-by-side view in VS Code's diff editor.
- **JSON Schema**: import, generate from a response, and validate every response, with errors listed by JSON path.
- **TypeScript generator**: interfaces or type aliases with nested and optional properties and enum hints.
- **Environments**: Development, Testing, Staging and Production presets; base URLs; plain and secret variables; globals and collection variables; dynamic variables; status bar switcher. Import and export without secrets.
- **Collections**: folders, drag and drop, duplicate, rename, delete, descriptions and templates. Import and export, with a report of every redacted value. Postman Collection v2.0/v2.1 import.
- **Performance**: DNS, TCP, TLS, time-to-first-byte and download phases from socket events, with unmeasured phases labelled; response-time trend with median and p95; slow-response and regression warnings.
- **OpenAPI 3.0/3.1**: JSON and YAML import, endpoint browser and documentation, request and collection generation, response contract validation, and breaking-change reports.
- **Testing**: assertions, variable extraction and request chaining; collection runner with iterations, delay and stop on failure; HTML reports.
- **Scripts**: pre-request and post-response scripts in a QuickJS WebAssembly sandbox, only in trusted workspaces and with per-script approval.
- **Health monitors** with uptime, latency trends and notifications while VS Code is open.
- **History** of every request, with compare and save to collection.
- Keyboard shortcuts for new request, new request from template, switching environment, send, save, focus URL and cancel.
