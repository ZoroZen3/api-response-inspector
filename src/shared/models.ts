// Domain models shared by the extension host, the core engine and the webview.
// Every persisted or transferred structure is declared here and has a matching
// runtime validator in `validation.ts`.

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export interface KeyValue {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  description?: string;
}

export interface MultipartField {
  id: string;
  key: string;
  enabled: boolean;
  kind: 'text' | 'file';
  /** Text value, or an absolute file path when `kind === 'file'`. */
  value: string;
  contentType?: string;
}

export type RequestBody =
  | { type: 'none' }
  | { type: 'json'; text: string }
  | { type: 'text'; text: string }
  | { type: 'xml'; text: string }
  | { type: 'form-urlencoded'; fields: KeyValue[] }
  | { type: 'multipart'; fields: MultipartField[] };

export type BodyType = RequestBody['type'];
export const BODY_TYPES: readonly BodyType[] = ['none', 'json', 'text', 'xml', 'form-urlencoded', 'multipart'];

export interface CustomAuthHeader {
  id: string;
  name: string;
  enabled: boolean;
}

/**
 * Authentication configuration. Sensitive values (tokens, passwords, API key
 * values, custom header values) are NOT part of this structure: they live in
 * VS Code SecretStorage, keyed by owner id and field (see `secretKeys` in storage/secretStore.ts).
 */
export type AuthConfig =
  | { type: 'none' }
  | { type: 'inherit' }
  | { type: 'bearer'; prefix: string }
  | { type: 'basic'; username: string }
  | { type: 'apiKey'; name: string; in: 'header' | 'query' }
  | { type: 'custom'; headers: CustomAuthHeader[] };

export type AuthType = AuthConfig['type'];

export interface RequestSettings {
  /** 0 disables the timeout. */
  timeoutMs: number;
  followRedirects: boolean;
  maxRedirects: number;
  /** Per-request only. There is deliberately no global switch. */
  verifyTls: boolean;
}

export const ASSERTION_SOURCES = [
  'status',
  'responseTime',
  'header',
  'jsonPath',
  'body',
  'contentType',
  'size',
  'schema',
] as const;
export type AssertionSource = (typeof ASSERTION_SOURCES)[number];

export const ASSERTION_OPERATORS = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'lessThan',
  'lessThanOrEqual',
  'greaterThan',
  'greaterThanOrEqual',
  'exists',
  'notExists',
  'matches',
  'isType',
  'isValid',
] as const;
export type AssertionOperator = (typeof ASSERTION_OPERATORS)[number];

export interface Assertion {
  id: string;
  enabled: boolean;
  source: AssertionSource;
  /** Header name for `header`, JSON path for `jsonPath`; unused otherwise. */
  property: string;
  operator: AssertionOperator;
  expected: string;
}

export const EXTRACTION_SOURCES = ['jsonPath', 'header', 'status', 'bodyRegex'] as const;
export type ExtractionSource = (typeof EXTRACTION_SOURCES)[number];
export type VariableScope = 'environment' | 'globals' | 'runtime';

export interface Extraction {
  id: string;
  enabled: boolean;
  source: ExtractionSource;
  /** JSON path, header name, or regular expression (first capture group). */
  expression: string;
  variable: string;
  scope: VariableScope;
}

export interface RequestScripts {
  preRequest: string;
  postResponse: string;
}

export interface OpenApiLink {
  specId: string;
  /** "METHOD /path", e.g. "GET /pets/{petId}". */
  operationKey: string;
}

export interface ApiRequest {
  id: string;
  name: string;
  description: string;
  method: HttpMethod;
  /** URL without the query string; may contain {{variables}}. */
  url: string;
  params: KeyValue[];
  headers: KeyValue[];
  body: RequestBody;
  auth: AuthConfig;
  settings: RequestSettings;
  assertions: Assertion[];
  extractions: Extraction[];
  scripts: RequestScripts;
  schemaId?: string;
  openapi?: OpenApiLink;
}

export interface RequestNode {
  kind: 'request';
  request: ApiRequest;
}

export interface FolderNode {
  kind: 'folder';
  id: string;
  name: string;
  description: string;
  auth: AuthConfig;
  items: CollectionItem[];
}

export type CollectionItem = RequestNode | FolderNode;

export interface Collection {
  version: 1;
  id: string;
  name: string;
  description: string;
  auth: AuthConfig;
  variables: KeyValue[];
  items: CollectionItem[];
  createdAt: number;
  updatedAt: number;
}

export interface EnvVariable {
  id: string;
  key: string;
  /** Empty string when `secret` is true: the real value is in SecretStorage. */
  value: string;
  secret: boolean;
  enabled: boolean;
}

export interface Environment {
  id: string;
  name: string;
  baseUrl: string;
  variables: EnvVariable[];
}

export const GLOBALS_ENVIRONMENT_ID = '__globals__';

export interface EnvironmentsState {
  version: 1;
  activeEnvironmentId: string | null;
  globals: Environment;
  environments: Environment[];
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export type BodyKind = 'json' | 'html' | 'xml' | 'text' | 'image' | 'binary' | 'empty';

export interface HttpHeader {
  name: string;
  value: string;
}

export interface Timings {
  /** Milliseconds from request start to the last byte of the response. */
  total: number;
  /** Phase durations in ms; null when the phase did not happen or cannot be measured. */
  dns: number | null;
  tcp: number | null;
  tls: number | null;
  /** Time to first byte, from the moment the request was written. */
  ttfb: number | null;
  download: number | null;
  /** Human-readable reasons for null phases. */
  notes: string[];
}

export interface RedirectHop {
  status: number;
  method: HttpMethod;
  url: string;
  location: string;
  strippedHeaders: string[];
}

export interface TlsInfo {
  protocol: string | null;
  cipher: string | null;
  authorized: boolean;
  authorizationError?: string;
  subject?: string;
  issuer?: string;
  validFrom?: string;
  validTo?: string;
  fingerprint256?: string;
  verificationDisabled: boolean;
}

export interface ResponseBody {
  kind: BodyKind;
  contentType: string;
  charset?: string;
  /** Decoded body size in bytes (after decompression). */
  size: number;
  /** Bytes received on the wire, when it differs from `size` (compressed). */
  encodedSize: number | null;
  truncated: boolean;
  /** Present for textual kinds. */
  text?: string;
  /** Present for image/binary kinds (may be capped; see `base64Truncated`). */
  base64?: string;
  base64Truncated?: boolean;
  /** Detected file type for binary data, e.g. "PNG image". */
  detectedType?: string;
}

export interface ApiResponse {
  status: number;
  statusText: string;
  httpVersion: string;
  url: string;
  headers: HttpHeader[];
  body: ResponseBody;
  timings: Timings;
  sizes: { headers: number; body: number };
  redirects: RedirectHop[];
  tls?: TlsInfo;
  remoteAddress?: string;
  warnings: string[];
  timestamp: number;
}

export const ERROR_CODES = [
  'INVALID_URL',
  'INVALID_REQUEST',
  'UNSUPPORTED_PROTOCOL',
  'DNS_FAILURE',
  'CONNECTION_REFUSED',
  'CONNECTION_RESET',
  'TIMEOUT',
  'CANCELLED',
  'TLS_ERROR',
  'TOO_MANY_REDIRECTS',
  'MALFORMED_RESPONSE',
  'BODY_ERROR',
  'NETWORK_ERROR',
  'SCRIPT_ERROR',
  'VARIABLE_ERROR',
  'UNKNOWN',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface RequestErrorInfo {
  code: ErrorCode;
  message: string;
  detail?: string;
  hint?: string;
  elapsedMs?: number;
}

// ---------------------------------------------------------------------------
// Post-processing results
// ---------------------------------------------------------------------------

export interface AssertionResult {
  assertionId: string;
  label: string;
  passed: boolean;
  actual?: string;
  message: string;
}

export interface ScriptTestResult {
  name: string;
  passed: boolean;
  message?: string;
}

export interface ValidationIssue {
  /** JSON path of the offending value, e.g. "$.data.items[0].id". */
  path: string;
  message: string;
  keyword: string;
  severity: 'error' | 'warning';
}

export interface ValidationReport {
  source: 'schema' | 'openapi';
  schemaName: string;
  valid: boolean;
  issues: ValidationIssue[];
  note?: string;
}

export type DiffKind = 'added' | 'removed' | 'changed' | 'type-changed' | 'array-length';

export interface DiffChange {
  path: string;
  kind: DiffKind;
  before?: unknown;
  after?: unknown;
  beforeType?: string;
  afterType?: string;
}

export interface DiffResult {
  changes: DiffChange[];
  counts: Record<DiffKind, number>;
  identical: boolean;
  /** True if the change list was capped. */
  truncated: boolean;
}

export interface PerformanceWarning {
  level: 'info' | 'warning';
  message: string;
}

export interface TimingSample {
  timestamp: number;
  total: number;
  status: number;
}

export interface PerformanceReport {
  warnings: PerformanceWarning[];
  samples: TimingSample[];
  stats: { count: number; min: number; max: number; median: number; p95: number; mean: number } | null;
}

export interface ExtractedVariable {
  variable: string;
  scope: VariableScope;
  /** Preview of the value; may be truncated. */
  preview: string;
  ok: boolean;
  message?: string;
}

export interface ResolvedRequestSummary {
  method: HttpMethod;
  url: string;
  /** Sensitive values are redacted. */
  headers: HttpHeader[];
  bodyPreview?: string;
  insecureTls: boolean;
}

export interface ExecutionResult {
  requestId: string;
  historyId?: string;
  response?: ApiResponse;
  error?: RequestErrorInfo;
  resolved?: ResolvedRequestSummary;
  assertions: AssertionResult[];
  scriptTests: ScriptTestResult[];
  scriptLogs: string[];
  extracted: ExtractedVariable[];
  validation?: ValidationReport;
  baselineDiff?: { result: DiffResult; baselineTimestamp: number };
  performance?: PerformanceReport;
  unresolvedVariables: string[];
}

// ---------------------------------------------------------------------------
// History, schemas, specs, monitors, templates, baselines
// ---------------------------------------------------------------------------

export interface HistoryEntry {
  id: string;
  timestamp: number;
  /** Request as configured (sensitive header values redacted). */
  request: ApiRequest;
  resolvedUrl: string;
  environmentName: string | null;
  collectionId?: string;
  status?: number;
  statusText?: string;
  durationMs?: number;
  size?: number;
  errorCode?: ErrorCode;
  errorMessage?: string;
  hasBody: boolean;
}

export interface StoredHistoryBody {
  version: 1;
  id: string;
  result: ExecutionResult;
}

export interface StoredSchema {
  version: 1;
  id: string;
  name: string;
  schema: Record<string, unknown>;
  createdAt: number;
}

export interface StoredSpec {
  version: 1;
  id: string;
  title: string;
  specVersion: string;
  apiVersion: string;
  sourcePath?: string;
  /** User-selected server URL (from `servers` or custom). */
  serverUrl: string;
  importedAt: number;
  /** The original document (parsed). $refs remain unresolved here. */
  document: Record<string, unknown>;
}

export interface MonitorDefinition {
  id: string;
  name: string;
  collectionId: string;
  requestId: string;
  intervalSeconds: number;
  /** Treat responses slower than this as degraded. */
  degradedThresholdMs: number;
  running: boolean;
  createdAt: number;
}

export interface MonitorCheck {
  timestamp: number;
  ok: boolean;
  status?: number;
  durationMs?: number;
  error?: string;
  failedAssertions: number;
}

export interface RequestTemplate {
  id: string;
  name: string;
  request: ApiRequest;
  createdAt: number;
}

export interface Baseline {
  version: 1;
  requestId: string;
  timestamp: number;
  status: number;
  bodyText: string;
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

export interface RunOptions {
  iterations: number;
  delayMs: number;
  stopOnFailure: boolean;
  /** Persist extracted variables to environments (otherwise runtime only). */
  persistVariables: boolean;
}

export interface RunItemResult {
  index: number;
  iteration: number;
  requestId: string;
  name: string;
  method: HttpMethod;
  url: string;
  status?: number;
  durationMs?: number;
  size?: number;
  passed: boolean;
  error?: string;
  assertions: AssertionResult[];
  scriptTests: ScriptTestResult[];
  validation?: ValidationReport;
}

export interface RunSummary {
  id: string;
  name: string;
  environmentName: string | null;
  startedAt: number;
  finishedAt: number | null;
  total: number;
  passed: number;
  failed: number;
  cancelled: boolean;
  options: RunOptions;
  items: RunItemResult[];
}

/** UI-facing description of whether a secret field has a value. */
export interface SecretFieldState {
  isSet: boolean;
  /** Mask, or the literal text if the value is purely a {{variable}} reference. */
  display: string;
}
