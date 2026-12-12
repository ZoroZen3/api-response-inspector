import { newId } from './ids';
import type {
  ApiRequest,
  Assertion,
  Collection,
  Environment,
  EnvironmentsState,
  EnvVariable,
  Extraction,
  FolderNode,
  KeyValue,
  RequestSettings,
  RunOptions,
} from './models';
import { GLOBALS_ENVIRONMENT_ID } from './models';

export const DEFAULT_SETTINGS: RequestSettings = {
  timeoutMs: 30000,
  followRedirects: true,
  maxRedirects: 10,
  verifyTls: true,
};

export function createKeyValue(key = '', value = '', enabled = true): KeyValue {
  return { id: newId(), key, value, enabled };
}

export function createRequest(partial: Partial<ApiRequest> = {}, settings: Partial<RequestSettings> = {}): ApiRequest {
  return {
    id: newId(),
    name: 'New Request',
    description: '',
    method: 'GET',
    url: '',
    params: [],
    headers: [],
    body: { type: 'none' },
    auth: { type: 'inherit' },
    settings: { ...DEFAULT_SETTINGS, ...settings },
    assertions: [],
    extractions: [],
    scripts: { preRequest: '', postResponse: '' },
    ...partial,
  };
}

export function createAssertion(partial: Partial<Assertion> = {}): Assertion {
  return {
    id: newId(),
    enabled: true,
    source: 'status',
    property: '',
    operator: 'equals',
    expected: '200',
    ...partial,
  };
}

export function createExtraction(partial: Partial<Extraction> = {}): Extraction {
  return {
    id: newId(),
    enabled: true,
    source: 'jsonPath',
    expression: '$.',
    variable: '',
    scope: 'environment',
    ...partial,
  };
}

export function createCollection(name: string): Collection {
  const now = Date.now();
  return {
    version: 1,
    id: newId(),
    name,
    description: '',
    auth: { type: 'none' },
    variables: [],
    items: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function createFolder(name: string): FolderNode {
  return { kind: 'folder', id: newId(), name, description: '', auth: { type: 'inherit' }, items: [] };
}

export function createEnvironment(name: string, baseUrl = ''): Environment {
  return { id: newId(), name, baseUrl, variables: [] };
}

export function createEnvVariable(key: string, value: string, secret = false): EnvVariable {
  return { id: newId(), key, value: secret ? '' : value, secret, enabled: true };
}

export function createEnvironmentsState(): EnvironmentsState {
  return {
    version: 1,
    activeEnvironmentId: null,
    globals: { id: GLOBALS_ENVIRONMENT_ID, name: 'Globals', baseUrl: '', variables: [] },
    environments: [],
  };
}

export const DEFAULT_RUN_OPTIONS: RunOptions = {
  iterations: 1,
  delayMs: 0,
  stopOnFailure: false,
  persistVariables: true,
};

/** Deep clone for plain JSON data. */
export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Deep-clones a request, assigning fresh ids to the request and every row.
 * Used for duplication and templates.
 */
export function cloneRequestWithNewIds(request: ApiRequest): ApiRequest {
  const copy = cloneJson(request);
  copy.id = newId();
  copy.params = copy.params.map((p) => ({ ...p, id: newId() }));
  copy.headers = copy.headers.map((h) => ({ ...h, id: newId() }));
  copy.assertions = copy.assertions.map((a) => ({ ...a, id: newId() }));
  copy.extractions = copy.extractions.map((e) => ({ ...e, id: newId() }));
  if (copy.body.type === 'form-urlencoded' || copy.body.type === 'multipart') {
    copy.body.fields = copy.body.fields.map((f) => ({ ...f, id: newId() })) as never;
  }
  if (copy.auth.type === 'custom') {
    copy.auth.headers = copy.auth.headers.map((h) => ({ ...h, id: newId() }));
  }
  return copy;
}
