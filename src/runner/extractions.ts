// Extracts values from responses into variables (request chaining).

import type { ApiResponse, ExtractedVariable, Extraction, VariableScope } from '../shared/models';
import { queryJsonPath } from '../shared/jsonPath';
import { getHeader } from '../response-inspector/analyze';
import { truncate } from '../shared/format';

export interface ExtractedValue extends ExtractedVariable {
  /** Full value (only present when ok). */
  value?: string;
}

function valueToString(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function applyExtractions(
  extractions: readonly Extraction[],
  response: ApiResponse,
  json: () => { ok: true; value: unknown } | { ok: false },
): ExtractedValue[] {
  const out: ExtractedValue[] = [];
  for (const ex of extractions) {
    if (!ex.enabled || ex.variable.trim() === '') continue;
    const base = { variable: ex.variable.trim(), scope: ex.scope as VariableScope };
    try {
      let value: string | undefined;
      switch (ex.source) {
        case 'status':
          value = String(response.status);
          break;
        case 'header':
          value = getHeader(response.headers, ex.expression);
          break;
        case 'jsonPath': {
          const parsed = json();
          if (!parsed.ok) throw new Error('The response body is not valid JSON.');
          const matches = queryJsonPath(parsed.value, ex.expression.trim() || '$');
          value = matches.length > 0 ? valueToString(matches[0]) : undefined;
          break;
        }
        case 'bodyRegex': {
          const m = new RegExp(ex.expression).exec(response.body.text ?? '');
          value = m ? (m[1] ?? m[0]) : undefined;
          break;
        }
      }
      if (value === undefined) {
        out.push({ ...base, preview: '', ok: false, message: `Nothing matched "${ex.expression}".` });
      } else {
        out.push({ ...base, preview: truncate(value, 120), ok: true, value });
      }
    } catch (err) {
      out.push({ ...base, preview: '', ok: false, message: (err as Error).message });
    }
  }
  return out;
}
