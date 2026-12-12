// Runtime validators (zod) for every persisted or imported structure.
// Each schema is typed against the interface in models.ts so the two cannot
// drift apart. Missing optional data is filled with defaults, which lets
// slightly older or hand-written files load.

import { z } from 'zod';
import {
  ASSERTION_OPERATORS,
  ASSERTION_SOURCES,
  EXTRACTION_SOURCES,
  HTTP_METHODS,
  type ApiRequest,
  type Assertion,
  type AuthConfig,
  type Collection,
  type CollectionItem,
  type Environment,
  type EnvironmentsState,
  type EnvVariable,
  type Extraction,
  type FolderNode,
  type KeyValue,
  type MonitorDefinition,
  type MultipartField,
  type RequestBody,
  type RequestNode,
  type RequestSettings,
  type RequestTemplate,
  type StoredSchema,
  type StoredSpec,
  type Baseline,
  GLOBALS_ENVIRONMENT_ID,
} from './models';
import { newId } from './ids';

const id = z.string().min(1).catch(() => newId());

export const KeyValueSchema: z.ZodType<KeyValue> = z.object({
  id,
  key: z.string().default(''),
  value: z.string().default(''),
  enabled: z.boolean().default(true),
  description: z.string().optional(),
});

export const MultipartFieldSchema: z.ZodType<MultipartField> = z.object({
  id,
  key: z.string().default(''),
  enabled: z.boolean().default(true),
  kind: z.enum(['text', 'file']).default('text'),
  value: z.string().default(''),
  contentType: z.string().optional(),
});

export const RequestBodySchema: z.ZodType<RequestBody> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('json'), text: z.string().default('') }),
  z.object({ type: z.literal('text'), text: z.string().default('') }),
  z.object({ type: z.literal('xml'), text: z.string().default('') }),
  z.object({ type: z.literal('form-urlencoded'), fields: z.array(KeyValueSchema).default([]) }),
  z.object({ type: z.literal('multipart'), fields: z.array(MultipartFieldSchema).default([]) }),
]);

export const AuthConfigSchema: z.ZodType<AuthConfig> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({ type: z.literal('inherit') }),
  z.object({ type: z.literal('bearer'), prefix: z.string().default('Bearer') }),
  z.object({ type: z.literal('basic'), username: z.string().default('') }),
  z.object({ type: z.literal('apiKey'), name: z.string().default(''), in: z.enum(['header', 'query']).default('header') }),
  z.object({
    type: z.literal('custom'),
    headers: z.array(z.object({ id, name: z.string().default(''), enabled: z.boolean().default(true) })).default([]),
  }),
]);

export const RequestSettingsSchema: z.ZodType<RequestSettings> = z.object({
  timeoutMs: z.number().int().min(0).max(3_600_000).default(30000),
  followRedirects: z.boolean().default(true),
  maxRedirects: z.number().int().min(0).max(50).default(10),
  verifyTls: z.boolean().default(true),
});

export const AssertionSchema: z.ZodType<Assertion> = z.object({
  id,
  enabled: z.boolean().default(true),
  source: z.enum(ASSERTION_SOURCES),
  property: z.string().default(''),
  operator: z.enum(ASSERTION_OPERATORS),
  expected: z.string().default(''),
});

export const ExtractionSchema: z.ZodType<Extraction> = z.object({
  id,
  enabled: z.boolean().default(true),
  source: z.enum(EXTRACTION_SOURCES),
  expression: z.string().default(''),
  variable: z.string().default(''),
  scope: z.enum(['environment', 'globals', 'runtime']).default('environment'),
});

export const ApiRequestSchema: z.ZodType<ApiRequest> = z.object({
  id,
  name: z.string().default('Request'),
  description: z.string().default(''),
  method: z.enum(HTTP_METHODS).default('GET'),
  url: z.string().default(''),
  params: z.array(KeyValueSchema).default([]),
  headers: z.array(KeyValueSchema).default([]),
  body: RequestBodySchema.default({ type: 'none' }),
  auth: AuthConfigSchema.default({ type: 'inherit' }),
  settings: RequestSettingsSchema.default({ timeoutMs: 30000, followRedirects: true, maxRedirects: 10, verifyTls: true }),
  assertions: z.array(AssertionSchema).default([]),
  extractions: z.array(ExtractionSchema).default([]),
  scripts: z.object({ preRequest: z.string().default(''), postResponse: z.string().default('') }).default({ preRequest: '', postResponse: '' }),
  schemaId: z.string().optional(),
  openapi: z.object({ specId: z.string(), operationKey: z.string() }).optional(),
});

// Declared first (lazily) because folders contain items recursively.
export const CollectionItemSchema: z.ZodType<CollectionItem> = z.lazy(() => z.union([RequestNodeSchema, FolderNodeSchema]));

export const RequestNodeSchema: z.ZodType<RequestNode> = z.object({
  kind: z.literal('request'),
  request: ApiRequestSchema,
});

export const FolderNodeSchema: z.ZodType<FolderNode> = z.object({
  kind: z.literal('folder'),
  id,
  name: z.string().default('Folder'),
  description: z.string().default(''),
  auth: AuthConfigSchema.default({ type: 'inherit' }),
  items: z.array(CollectionItemSchema).default([]),
});

export const CollectionSchema: z.ZodType<Collection> = z.object({
  version: z.literal(1).default(1),
  id,
  name: z.string().default('Collection'),
  description: z.string().default(''),
  auth: AuthConfigSchema.default({ type: 'none' }),
  variables: z.array(KeyValueSchema).default([]),
  items: z.array(CollectionItemSchema).default([]),
  createdAt: z.number().default(() => Date.now()),
  updatedAt: z.number().default(() => Date.now()),
});

export const EnvVariableSchema: z.ZodType<EnvVariable> = z.object({
  id,
  key: z.string().default(''),
  value: z.string().default(''),
  secret: z.boolean().default(false),
  enabled: z.boolean().default(true),
});

export const EnvironmentSchema: z.ZodType<Environment> = z.object({
  id,
  name: z.string().default('Environment'),
  baseUrl: z.string().default(''),
  variables: z.array(EnvVariableSchema).default([]),
});

export const EnvironmentsStateSchema: z.ZodType<EnvironmentsState> = z.object({
  version: z.literal(1).default(1),
  activeEnvironmentId: z.string().nullable().default(null),
  globals: EnvironmentSchema.default({ id: GLOBALS_ENVIRONMENT_ID, name: 'Globals', baseUrl: '', variables: [] }),
  environments: z.array(EnvironmentSchema).default([]),
});

export const StoredSchemaSchema: z.ZodType<StoredSchema> = z.object({
  version: z.literal(1).default(1),
  id,
  name: z.string(),
  schema: z.record(z.string(), z.unknown()),
  createdAt: z.number().default(() => Date.now()),
});

export const StoredSpecSchema: z.ZodType<StoredSpec> = z.object({
  version: z.literal(1).default(1),
  id,
  title: z.string(),
  specVersion: z.string(),
  apiVersion: z.string().default(''),
  sourcePath: z.string().optional(),
  serverUrl: z.string().default(''),
  importedAt: z.number().default(() => Date.now()),
  document: z.record(z.string(), z.unknown()),
});

export const MonitorDefinitionSchema: z.ZodType<MonitorDefinition> = z.object({
  id,
  name: z.string(),
  collectionId: z.string(),
  requestId: z.string(),
  intervalSeconds: z.number().int().min(10).max(86400),
  degradedThresholdMs: z.number().int().min(1).default(1000),
  running: z.boolean().default(false),
  createdAt: z.number().default(() => Date.now()),
});

export const RequestTemplateSchema: z.ZodType<RequestTemplate> = z.object({
  id,
  name: z.string(),
  request: ApiRequestSchema,
  createdAt: z.number().default(() => Date.now()),
});

export const BaselineSchema: z.ZodType<Baseline> = z.object({
  version: z.literal(1).default(1),
  requestId: z.string(),
  timestamp: z.number(),
  status: z.number(),
  bodyText: z.string(),
});

// ---------------------------------------------------------------------------
// Portable file formats
// ---------------------------------------------------------------------------

export const COLLECTION_FORMAT = 'api-response-inspector.collection';
export const ENVIRONMENTS_FORMAT = 'api-response-inspector.environments';

export const CollectionExportFileSchema = z.object({
  format: z.literal(COLLECTION_FORMAT),
  formatVersion: z.literal(1),
  exportedAt: z.string().optional(),
  collection: CollectionSchema,
});
export type CollectionExportFile = z.infer<typeof CollectionExportFileSchema>;

export const EnvironmentsExportFileSchema = z.object({
  format: z.literal(ENVIRONMENTS_FORMAT),
  formatVersion: z.literal(1),
  exportedAt: z.string().optional(),
  environments: z.array(EnvironmentSchema),
  globals: EnvironmentSchema.optional(),
});
export type EnvironmentsExportFile = z.infer<typeof EnvironmentsExportFileSchema>;

/** Formats a zod error as a short, readable message. */
export function formatZodError(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((i) => `${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`)
    .join('; ');
}
