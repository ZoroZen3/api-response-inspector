// Typed message protocol between webviews and the extension host.
// Messages from webviews are validated with zod on arrival
// (extension/protocol.ts); messages to webviews are trusted.

import type {
  ApiRequest,
  DiffResult,
  ExecutionResult,
  MonitorCheck,
  MonitorDefinition,
  RunOptions,
  RunSummary,
  SecretFieldState,
} from './models';
import type { AuthSecretField } from '../storage/secretStore';

export type ViewKind = 'request' | 'runner' | 'compare' | 'openapiDoc' | 'breaking' | 'monitor';

export interface VariableInfo {
  name: string;
  source: string;
  secret: boolean;
  /** Value preview for non-secret variables (truncated). */
  preview?: string;
}

export interface EnvironmentSummary {
  activeId: string | null;
  activeName: string | null;
  environments: Array<{ id: string; name: string }>;
  variables: VariableInfo[];
}

export interface HistoryItemSummary {
  id: string;
  timestamp: number;
  status?: number;
  durationMs?: number;
  errorCode?: string;
  hasBody: boolean;
}

export interface RequestViewState {
  request: ApiRequest;
  collectionId?: string;
  collectionName?: string;
  /** Breadcrumb of folders inside the collection. */
  location?: string[];
  dirty: boolean;
  environment: EnvironmentSummary;
  secrets: Partial<Record<AuthSecretField, SecretFieldState>>;
  /** Effective auth description when the request inherits auth. */
  inheritedAuth?: string;
  schemas: Array<{ id: string; name: string }>;
  baseline: { timestamp: number } | null;
  lastResult?: ExecutionResult;
  history: HistoryItemSummary[];
  openapi?: { specTitle: string; operationKey: string; missing: boolean };
  scriptsAllowed: { trusted: boolean; enabled: boolean };
}

// --- Common -----------------------------------------------------------------

export type CommonInbound =
  | { type: 'ready' }
  | { type: 'copy'; text: string }
  | { type: 'openInEditor'; content: string; language: string }
  | { type: 'saveToFile'; content: string; defaultName: string; encoding: 'utf8' | 'base64' }
  | { type: 'showLogs' };

export type CommonOutbound = { type: 'notify'; level: 'info' | 'warning' | 'error'; message: string };

// --- Request view -------------------------------------------------------------

export type RequestInbound =
  | CommonInbound
  | { type: 'updateDraft'; request: ApiRequest }
  | { type: 'send'; request: ApiRequest }
  | { type: 'cancel' }
  | { type: 'save'; request: ApiRequest }
  | { type: 'saveAs'; request: ApiRequest }
  | { type: 'setSecret'; field: AuthSecretField; label: string }
  | { type: 'clearSecret'; field: AuthSecretField }
  | { type: 'pickFile'; fieldId: string }
  | { type: 'generateSchema' }
  | { type: 'importSchema' }
  | { type: 'attachSchema'; schemaId: string | null }
  | { type: 'setBaseline' }
  | { type: 'clearBaseline' }
  | { type: 'diffBaselineNative' }
  | { type: 'compareWithHistory'; historyId: string }
  | { type: 'loadHistoryResult'; historyId: string }
  | { type: 'exportReport' }
  | { type: 'switchEnvironment' }
  | { type: 'createMonitor' }
  | { type: 'saveAsTemplate'; request: ApiRequest };

export type RequestOutbound =
  | CommonOutbound
  | { type: 'init'; state: RequestViewState }
  | { type: 'requestStarted' }
  | { type: 'result'; result: ExecutionResult }
  | { type: 'secrets'; secrets: RequestViewState['secrets']; inheritedAuth?: string }
  | { type: 'environment'; environment: EnvironmentSummary }
  | { type: 'schemas'; schemas: RequestViewState['schemas']; attachedId: string | null }
  | { type: 'requestReplaced'; request: ApiRequest; dirty: boolean; collectionName?: string; location?: string[] }
  | { type: 'dirty'; dirty: boolean }
  | { type: 'baseline'; baseline: RequestViewState['baseline'] }
  | { type: 'filePicked'; fieldId: string; path: string }
  | { type: 'history'; history: HistoryItemSummary[] }
  | { type: 'command'; command: 'send' | 'save' | 'focusUrl' };

// --- Runner view ----------------------------------------------------------------

export interface RunnerInit {
  name: string;
  collectionId: string;
  requests: Array<{ id: string; name: string; method: string; url: string; path: string }>;
  options: RunOptions;
  environmentName: string | null;
}

export type RunnerInbound =
  | CommonInbound
  | { type: 'startRun'; options: RunOptions; requestIds: string[] }
  | { type: 'cancelRun' }
  | { type: 'exportRunReport' }
  | { type: 'exportRunJson' }
  | { type: 'openRequest'; requestId: string };

export type RunnerOutbound = CommonOutbound | { type: 'runProgress'; summary: RunSummary } | { type: 'runState'; running: boolean };

// --- Compare view ---------------------------------------------------------------

export interface CompareSide {
  label: string;
  timestamp: number;
  status?: number;
  body: string;
}

export interface CompareInit {
  left: CompareSide;
  right: CompareSide;
  diff: DiffResult;
}

export type CompareInbound =
  | CommonInbound
  | { type: 'rediff'; arrayKey: string; ignorePaths: string[] }
  | { type: 'openNativeDiff' };

export type CompareOutbound = CommonOutbound | { type: 'diff'; diff: DiffResult };

// --- OpenAPI documentation / breaking changes -----------------------------------

export interface OpenApiDocInit {
  specId: string;
  specTitle: string;
  specVersion: string;
  serverUrl: string;
  /** Dereferenced operation (OperationInfo) for display. */
  operation: unknown;
}

export type OpenApiDocInbound = CommonInbound | { type: 'createRequest' };

export interface BreakingInit {
  oldName: string;
  newName: string;
  changes: Array<{ severity: 'breaking' | 'warning' | 'info'; operation: string; location: string; message: string }>;
}

// --- Monitors ---------------------------------------------------------------------

export interface MonitorView {
  definition: MonitorDefinition;
  checks: MonitorCheck[];
  health: 'up' | 'degraded' | 'down' | 'unknown';
  running: boolean;
  nextRunAt: number | null;
  requestName: string;
  collectionName: string;
}

export type MonitorInbound =
  | CommonInbound
  | { type: 'startMonitor'; id: string }
  | { type: 'stopMonitor'; id: string }
  | { type: 'deleteMonitor'; id: string }
  | { type: 'openRequest'; collectionId: string; requestId: string };

export type MonitorOutbound = CommonOutbound | { type: 'monitors'; monitors: MonitorView[] };

// --- Initial payload embedded in the HTML ----------------------------------------

export type InitialPayload =
  | { view: 'request' }
  | { view: 'runner'; init: RunnerInit }
  | { view: 'compare'; init: CompareInit }
  | { view: 'openapiDoc'; init: OpenApiDocInit }
  | { view: 'breaking'; init: BreakingInit }
  | { view: 'monitor'; monitors: MonitorView[] };
