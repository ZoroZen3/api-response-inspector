// Validates messages coming from webviews. Webview content is treated as
// untrusted input: anything that does not match is dropped and logged.

import { z } from 'zod';
import { ApiRequestSchema } from '../shared/validation';
import type { CompareInbound, MonitorInbound, OpenApiDocInbound, RequestInbound, RunnerInbound, CommonInbound } from '../shared/messages';

const secretField = z.union([z.enum(['token', 'password', 'apiKey']), z.string().regex(/^header:[A-Za-z0-9_-]{1,64}$/)]) as z.ZodType<
  'token' | 'password' | 'apiKey' | `header:${string}`
>;
const safeId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const runOptions = z.object({
  iterations: z.number().int().min(1).max(1000),
  delayMs: z.number().int().min(0).max(600000),
  stopOnFailure: z.boolean(),
  persistVariables: z.boolean(),
});

const common = [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('copy'), text: z.string().max(100 * 1024 * 1024) }),
  z.object({ type: z.literal('openInEditor'), content: z.string(), language: z.string().regex(/^[a-z0-9-]{1,32}$/) }),
  z.object({
    type: z.literal('saveToFile'),
    content: z.string(),
    defaultName: z.string().max(200),
    encoding: z.enum(['utf8', 'base64']),
  }),
  z.object({ type: z.literal('showLogs') }),
] as const;

const requestSchema = z.discriminatedUnion('type', [
  ...common,
  z.object({ type: z.literal('updateDraft'), request: ApiRequestSchema }),
  z.object({ type: z.literal('send'), request: ApiRequestSchema }),
  z.object({ type: z.literal('cancel') }),
  z.object({ type: z.literal('save'), request: ApiRequestSchema }),
  z.object({ type: z.literal('saveAs'), request: ApiRequestSchema }),
  z.object({ type: z.literal('setSecret'), field: secretField, label: z.string().max(200) }),
  z.object({ type: z.literal('clearSecret'), field: secretField }),
  z.object({ type: z.literal('pickFile'), fieldId: safeId }),
  z.object({ type: z.literal('generateSchema') }),
  z.object({ type: z.literal('importSchema') }),
  z.object({ type: z.literal('attachSchema'), schemaId: safeId.nullable() }),
  z.object({ type: z.literal('setBaseline') }),
  z.object({ type: z.literal('clearBaseline') }),
  z.object({ type: z.literal('diffBaselineNative') }),
  z.object({ type: z.literal('compareWithHistory'), historyId: safeId }),
  z.object({ type: z.literal('loadHistoryResult'), historyId: safeId }),
  z.object({ type: z.literal('exportReport') }),
  z.object({ type: z.literal('switchEnvironment') }),
  z.object({ type: z.literal('createMonitor') }),
  z.object({ type: z.literal('saveAsTemplate'), request: ApiRequestSchema }),
]);

const runnerSchema = z.discriminatedUnion('type', [
  ...common,
  z.object({ type: z.literal('startRun'), options: runOptions, requestIds: z.array(safeId).max(10000) }),
  z.object({ type: z.literal('cancelRun') }),
  z.object({ type: z.literal('exportRunReport') }),
  z.object({ type: z.literal('exportRunJson') }),
  z.object({ type: z.literal('openRequest'), requestId: safeId }),
]);

const compareSchema = z.discriminatedUnion('type', [
  ...common,
  z.object({ type: z.literal('rediff'), arrayKey: z.string().max(100), ignorePaths: z.array(z.string().max(500)).max(100) }),
  z.object({ type: z.literal('openNativeDiff') }),
]);

const openapiDocSchema = z.discriminatedUnion('type', [...common, z.object({ type: z.literal('createRequest') })]);

const monitorSchema = z.discriminatedUnion('type', [
  ...common,
  z.object({ type: z.literal('startMonitor'), id: safeId }),
  z.object({ type: z.literal('stopMonitor'), id: safeId }),
  z.object({ type: z.literal('deleteMonitor'), id: safeId }),
  z.object({ type: z.literal('openRequest'), collectionId: safeId, requestId: safeId }),
]);

const commonSchema = z.discriminatedUnion('type', [...common]);

function parser<T>(schema: z.ZodType) {
  return (raw: unknown): { ok: true; message: T } | { ok: false; error: string } => {
    const result = schema.safeParse(raw);
    if (result.success) return { ok: true, message: result.data as T };
    const type = typeof raw === 'object' && raw && 'type' in raw ? String((raw as { type: unknown }).type) : '?';
    return { ok: false, error: `Rejected webview message "${type}": ${result.error.issues[0]?.message ?? 'invalid'}` };
  };
}

export const parseRequestMessage = parser<RequestInbound>(requestSchema);
export const parseRunnerMessage = parser<RunnerInbound>(runnerSchema);
export const parseCompareMessage = parser<CompareInbound>(compareSchema);
export const parseOpenApiDocMessage = parser<OpenApiDocInbound>(openapiDocSchema);
export const parseMonitorMessage = parser<MonitorInbound>(monitorSchema);
export const parseCommonMessage = parser<CommonInbound>(commonSchema);
