// Detects breaking changes between two versions of an OpenAPI document.
//
// Rules (from the point of view of existing clients):
//  breaking - operation removed; success response removed; new required
//             parameter or body field; parameter/field type changed; response
//             property removed or type changed; request enum value removed;
//             request body became required; security added.
//  warning  - parameter removed; response property became optional or
//             nullable; response enum value added; operation deprecated.
//  info     - operation added; optional parameter added.

import { dereference, isRecord, type OasDocument } from './parse';
import { listOperations, type OperationInfo, type OasMediaType } from './operations';
import { toJsonSchema } from './schemaConvert';

export type ChangeSeverity = 'breaking' | 'warning' | 'info';

export interface SpecChange {
  severity: ChangeSeverity;
  operation: string;
  location: string;
  message: string;
}

type Schema = Record<string, unknown>;

function typeSet(s: Schema): Set<string> {
  const t = s.type;
  const set = new Set<string>(Array.isArray(t) ? t.filter((x): x is string => typeof x === 'string') : typeof t === 'string' ? [t] : []);
  if (set.size === 0) {
    if (isRecord(s.properties)) set.add('object');
    if (s.items) set.add('array');
  }
  if (set.has('integer') && set.has('number')) set.delete('integer');
  return set;
}

function fmtTypes(set: Set<string>): string {
  return set.size === 0 ? 'any' : [...set].join(' | ');
}

/** Merges allOf members into one schema so properties can be compared. */
function flattenAllOf(s: Schema, depth = 0): Schema {
  if (!Array.isArray(s.allOf) || depth > 10) return s;
  const { allOf, ...rest } = s;
  const merged: Schema = { ...rest };
  const properties: Record<string, unknown> = isRecord(rest.properties) ? { ...rest.properties } : {};
  const required = new Set<string>(Array.isArray(rest.required) ? (rest.required as string[]) : []);
  for (const part of allOf as unknown[]) {
    if (!isRecord(part)) continue;
    const flat = flattenAllOf(part, depth + 1);
    if (isRecord(flat.properties)) Object.assign(properties, flat.properties);
    if (Array.isArray(flat.required)) for (const r of flat.required as string[]) required.add(r);
    if (flat.type !== undefined && merged.type === undefined) merged.type = flat.type;
    if (flat.items !== undefined && merged.items === undefined) merged.items = flat.items;
    if (flat.enum !== undefined && merged.enum === undefined) merged.enum = flat.enum;
  }
  if (Object.keys(properties).length > 0) merged.properties = properties;
  if (required.size > 0) merged.required = [...required];
  return merged;
}

function normalize(schema: unknown, doc: OasDocument, version: string): Schema {
  return toJsonSchema(dereference(schema, doc), version);
}

function compareSchemas(oldRaw: Schema, newRaw: Schema, path: string, direction: 'request' | 'response', push: (sev: ChangeSeverity, loc: string, msg: string) => void, depth = 0): void {
  if (depth > 20) return;
  const oldS = flattenAllOf(oldRaw);
  const newS = flattenAllOf(newRaw);
  const ot = typeSet(oldS);
  const nt = typeSet(newS);
  if (ot.size > 0 && nt.size > 0) {
    const oNoNull = new Set([...ot].filter((t) => t !== 'null'));
    const nNoNull = new Set([...nt].filter((t) => t !== 'null'));
    const intToNum = oNoNull.has('integer') && nNoNull.has('number');
    const numToInt = oNoNull.has('number') && nNoNull.has('integer');
    const sameCore = [...oNoNull].every((t) => nNoNull.has(t) || (t === 'integer' && intToNum)) && [...nNoNull].every((t) => oNoNull.has(t) || (t === 'number' && intToNum) || (t === 'integer' && numToInt));
    if (!sameCore || (direction === 'response' && intToNum) || (direction === 'request' && numToInt)) {
      push('breaking', path, `Type changed from ${fmtTypes(ot)} to ${fmtTypes(nt)}.`);
      return;
    }
    if (direction === 'response' && !ot.has('null') && nt.has('null')) push('warning', path, 'Value may now be null.');
    if (direction === 'request' && ot.has('null') && !nt.has('null')) push('breaking', path, 'null is no longer accepted.');
  }
  // Enums
  const oEnum = Array.isArray(oldS.enum) ? (oldS.enum as unknown[]) : null;
  const nEnum = Array.isArray(newS.enum) ? (newS.enum as unknown[]) : null;
  if (oEnum && nEnum) {
    const removed = oEnum.filter((v) => !nEnum.some((n) => JSON.stringify(n) === JSON.stringify(v)));
    const added = nEnum.filter((v) => !oEnum.some((o) => JSON.stringify(o) === JSON.stringify(v)));
    if (direction === 'request' && removed.length) push('breaking', path, `Enum values no longer accepted: ${removed.map((v) => JSON.stringify(v)).join(', ')}.`);
    if (direction === 'response' && added.length) push('warning', path, `New enum values may be returned: ${added.map((v) => JSON.stringify(v)).join(', ')}.`);
  } else if (!oEnum && nEnum && direction === 'request') {
    push('breaking', path, 'Value is now restricted to an enum.');
  }
  // Objects
  const oProps = isRecord(oldS.properties) ? oldS.properties : {};
  const nProps = isRecord(newS.properties) ? newS.properties : {};
  const oReq = new Set(Array.isArray(oldS.required) ? (oldS.required as string[]) : []);
  const nReq = new Set(Array.isArray(newS.required) ? (newS.required as string[]) : []);
  for (const [key, oProp] of Object.entries(oProps)) {
    const loc = `${path}.${key}`;
    const nProp = nProps[key];
    if (nProp === undefined) {
      if (direction === 'response') push('breaking', loc, 'Property removed from the response.');
      else push('warning', loc, 'Property removed from the request schema.');
      continue;
    }
    if (direction === 'response' && oReq.has(key) && !nReq.has(key)) push('warning', loc, 'Property is no longer guaranteed (became optional).');
    if (direction === 'request' && !oReq.has(key) && nReq.has(key)) push('breaking', loc, 'Property became required.');
    if (isRecord(oProp) && isRecord(nProp)) compareSchemas(oProp, nProp, loc, direction, push, depth + 1);
  }
  for (const key of Object.keys(nProps)) {
    if (key in oProps) continue;
    if (direction === 'request' && nReq.has(key)) push('breaking', `${path}.${key}`, 'New required property.');
  }
  // Arrays
  if (isRecord(oldS.items) && isRecord(newS.items)) compareSchemas(oldS.items, newS.items, `${path}[]`, direction, push, depth + 1);
}

function jsonMedia(list: OasMediaType[]): OasMediaType | undefined {
  return list.find((m) => /json/i.test(m.contentType));
}

export function detectBreakingChanges(oldDoc: OasDocument, newDoc: OasDocument): SpecChange[] {
  const oldVersion = String(oldDoc.openapi ?? '3.0.0');
  const newVersion = String(newDoc.openapi ?? '3.0.0');
  const oldOps = new Map(listOperations(oldDoc).map((o) => [o.key, o]));
  const newOps = new Map(listOperations(newDoc).map((o) => [o.key, o]));
  const changes: SpecChange[] = [];

  for (const [key, oldOp] of oldOps) {
    const newOp = newOps.get(key);
    const push = (severity: ChangeSeverity, location: string, message: string) => changes.push({ severity, operation: key, location, message });
    if (!newOp) {
      push('breaking', key, 'Operation removed.');
      continue;
    }
    compareOperation(oldOp, newOp, oldDoc, newDoc, oldVersion, newVersion, push);
  }
  for (const key of newOps.keys()) {
    if (!oldOps.has(key)) changes.push({ severity: 'info', operation: key, location: key, message: 'Operation added.' });
  }
  const rank: Record<ChangeSeverity, number> = { breaking: 0, warning: 1, info: 2 };
  return changes.sort((a, b) => rank[a.severity] - rank[b.severity] || a.operation.localeCompare(b.operation));
}

function compareOperation(
  oldOp: OperationInfo,
  newOp: OperationInfo,
  oldDoc: OasDocument,
  newDoc: OasDocument,
  oldVersion: string,
  newVersion: string,
  push: (sev: ChangeSeverity, loc: string, msg: string) => void,
): void {
  if (!oldOp.deprecated && newOp.deprecated) push('warning', oldOp.key, 'Operation is now deprecated.');

  // Parameters
  for (const op of oldOp.parameters) {
    const np = newOp.parameters.find((p) => p.name === op.name && p.in === op.in);
    const loc = `${op.in} parameter "${op.name}"`;
    if (!np) {
      push('warning', loc, 'Parameter removed.');
      continue;
    }
    if (!op.required && np.required) push('breaking', loc, 'Parameter became required.');
    if (op.schema && np.schema) {
      compareSchemas(normalize(op.schema, oldDoc, oldVersion), normalize(np.schema, newDoc, newVersion), loc, 'request', push);
    }
  }
  for (const np of newOp.parameters) {
    if (oldOp.parameters.some((p) => p.name === np.name && p.in === np.in)) continue;
    const loc = `${np.in} parameter "${np.name}"`;
    if (np.required) push('breaking', loc, 'New required parameter.');
    else push('info', loc, 'New optional parameter.');
  }

  // Request body
  if (newOp.requestBody?.required && !oldOp.requestBody?.required) push('breaking', 'request body', 'Request body became required.');
  const oBody = oldOp.requestBody ? jsonMedia(oldOp.requestBody.content) : undefined;
  const nBody = newOp.requestBody ? jsonMedia(newOp.requestBody.content) : undefined;
  if (oBody?.schema && nBody?.schema) {
    compareSchemas(normalize(oBody.schema, oldDoc, oldVersion), normalize(nBody.schema, newDoc, newVersion), 'request body $', 'request', push);
  } else if (oBody && !nBody && newOp.requestBody) {
    push('breaking', 'request body', `JSON request body is no longer accepted (now: ${newOp.requestBody.content.map((c) => c.contentType).join(', ')}).`);
  }

  // Responses
  for (const oResp of oldOp.responses) {
    const nResp = newOp.responses.find((r) => r.status === oResp.status);
    if (!nResp) {
      if (/^2/.test(oResp.status)) push('breaking', `response ${oResp.status}`, 'Success response removed.');
      else push('warning', `response ${oResp.status}`, 'Response removed.');
      continue;
    }
    const oMedia = jsonMedia(oResp.content);
    const nMedia = jsonMedia(nResp.content);
    if (oMedia && !nMedia && nResp.content.length > 0) {
      push('breaking', `response ${oResp.status}`, 'JSON response body is no longer returned.');
    } else if (oMedia?.schema && nMedia?.schema) {
      compareSchemas(normalize(oMedia.schema, oldDoc, oldVersion), normalize(nMedia.schema, newDoc, newVersion), `response ${oResp.status} $`, 'response', push);
    }
  }

  // Security
  if (oldOp.security.length === 0 && newOp.security.length > 0) {
    push('breaking', 'security', `Authentication is now required (${newOp.security.map((s) => s.name).join(', ')}).`);
  }
}
