# Roadmap

This page lists work that is planned or being considered. None of it is in the extension yet. Order within a section is rough priority, not a promise of dates.

## Next

- **External `$ref`s in OpenAPI.** Follow references to other local files, which multi-file specs need. Remote references would stay off unless the user allows them.
- **Swagger 2.0 import**, by converting to OpenAPI 3.0 on import.
- **Cookie jar.** Optionally keep cookies between requests per environment, with a view to inspect and clear them.
- **Data-driven runs.** Feed the collection runner from a CSV or JSON file, with one iteration per row.
- **Response examples from OpenAPI.** Compare a response with the example documented in the spec.

## Later

- **HTTP/2** support, with timing phases where the protocol allows them to be measured.
- **OAuth 2.0** authorization-code (with PKCE) and client-credentials flows, with tokens kept in SecretStorage and refreshed automatically.
- **Digest and AWS Signature v4** authentication.
- **Code snippets**: export a request as curl, fetch or other common forms, with secrets left as placeholders.
- **curl import**: paste a curl command to create a request.
- **Workspace collections**: optionally store collections in the workspace (for example `.api-inspector/`) so a team can review them in version control. Secrets would stay in SecretStorage.
- **GraphQL** body type with schema introspection.
- **WebSocket and Server-Sent Events** inspection.

## Being considered

- Persisting monitor results between sessions.
- Grouping and filtering history by collection, environment or status.
- More report formats, such as JUnit XML for CI systems.

## Will not do

- **A global switch to turn off TLS verification.** Trust a CA with `apiInspector.tls.extraCaCertificates`, or turn verification off for one request.
- **Telemetry.**
- **Running scripts outside the sandbox**, or without the user's approval.
- **Cloud sync or accounts.** Collections stay on your machine.

Ideas and requests are welcome as GitHub issues.
