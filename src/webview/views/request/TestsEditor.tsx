import type { ApiRequest, Assertion, AssertionOperator, AssertionSource, ExecutionResult, Extraction, ExtractionSource, VariableScope } from '../../../shared/models';
import { ASSERTION_OPERATORS, ASSERTION_SOURCES, EXTRACTION_SOURCES } from '../../../shared/models';
import { createAssertion, createExtraction } from '../../../shared/defaults';
import { Button, cx } from '../../components/ui';
import type { RequestEditorProps } from './RequestEditor';

const SOURCE_LABELS: Record<AssertionSource, string> = {
  status: 'Status code',
  responseTime: 'Response time (ms)',
  header: 'Header',
  jsonPath: 'JSON path',
  body: 'Body text',
  contentType: 'Content type',
  size: 'Body size (bytes)',
  schema: 'Schema',
};

const OPERATOR_LABELS: Record<AssertionOperator, string> = {
  equals: 'equals',
  notEquals: 'does not equal',
  contains: 'contains',
  notContains: 'does not contain',
  lessThan: '<',
  lessThanOrEqual: '≤',
  greaterThan: '>',
  greaterThanOrEqual: '≥',
  exists: 'exists',
  notExists: 'does not exist',
  matches: 'matches regex',
  isType: 'is of type',
  isValid: 'is valid',
};

const NO_EXPECTED: AssertionOperator[] = ['exists', 'notExists', 'isValid'];

export function operatorsFor(source: AssertionSource): AssertionOperator[] {
  if (source === 'schema') return ['isValid'];
  const numeric: AssertionOperator[] = ['equals', 'notEquals', 'lessThan', 'lessThanOrEqual', 'greaterThan', 'greaterThanOrEqual'];
  if (source === 'status' || source === 'responseTime' || source === 'size') return numeric;
  if (source === 'body' || source === 'contentType') return ['equals', 'notEquals', 'contains', 'notContains', 'matches'];
  return ASSERTION_OPERATORS.filter((o) => o !== 'isValid');
}

const EXTRACTION_HINTS: Record<ExtractionSource, string> = {
  jsonPath: '$.data.token',
  header: 'X-Request-Id',
  status: '(no expression)',
  bodyRegex: 'id="(\\w+)"',
};

export function TestsEditor({ request, change, lastResult }: { request: ApiRequest; change: RequestEditorProps['change']; lastResult?: ExecutionResult }) {
  const setAssertions = (fn: (a: Assertion[]) => Assertion[]) => change((r) => ({ ...r, assertions: fn(r.assertions) }));
  const setExtractions = (fn: (e: Extraction[]) => Extraction[]) => change((r) => ({ ...r, extractions: fn(r.extractions) }));
  const results = new Map(lastResult?.assertions.map((a) => [a.assertionId, a]) ?? []);

  return (
    <div className="flex flex-col gap-6">
      <section>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">Assertions</h3>
          <span className="text-[0.85em] text-muted">Checked after every response; failures are reported in the Tests tab and by the collection runner.</span>
        </div>
        {request.assertions.length > 0 && (
          <table className="mb-2 w-full border-collapse" aria-label="Assertions">
            <tbody>
              {request.assertions.map((a) => {
                const update = (patch: Partial<Assertion>) => setAssertions((list) => list.map((x) => (x.id === a.id ? { ...x, ...patch } : x)));
                const ops = operatorsFor(a.source);
                const result = results.get(a.id);
                return (
                  <tr key={a.id} className={cx(!a.enabled && 'opacity-60')}>
                    <td className="w-7 text-center">
                      <input type="checkbox" checked={a.enabled} onChange={(e) => update({ enabled: e.target.checked })} aria-label="Enabled" />
                    </td>
                    <td className="w-44 p-0.5">
                      <select
                        className="w-full px-1 py-1"
                        value={a.source}
                        aria-label="Subject"
                        onChange={(e) => {
                          const source = e.target.value as AssertionSource;
                          const allowed = operatorsFor(source);
                          update({ source, operator: allowed.includes(a.operator) ? a.operator : allowed[0]! });
                        }}
                      >
                        {ASSERTION_SOURCES.map((s) => (
                          <option key={s} value={s}>
                            {SOURCE_LABELS[s]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-0.5">
                      {(a.source === 'header' || a.source === 'jsonPath') && (
                        <input className="mono w-full px-1.5 py-1" value={a.property} placeholder={a.source === 'header' ? 'Header name' : '$.data.id'} aria-label={a.source === 'header' ? 'Header name' : 'JSON path'} onChange={(e) => update({ property: e.target.value })} />
                      )}
                    </td>
                    <td className="w-40 p-0.5">
                      <select className="w-full px-1 py-1" value={a.operator} aria-label="Operator" onChange={(e) => update({ operator: e.target.value as AssertionOperator })}>
                        {ops.map((o) => (
                          <option key={o} value={o}>
                            {OPERATOR_LABELS[o]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-0.5">
                      {!NO_EXPECTED.includes(a.operator) &&
                        (a.operator === 'isType' ? (
                          <select className="w-full px-1 py-1" value={a.expected} aria-label="Expected type" onChange={(e) => update({ expected: e.target.value })}>
                            {['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'].map((t) => (
                              <option key={t}>{t}</option>
                            ))}
                          </select>
                        ) : (
                          <input className="mono w-full px-1.5 py-1" value={a.expected} placeholder="Expected" aria-label="Expected value" onChange={(e) => update({ expected: e.target.value })} />
                        ))}
                    </td>
                    <td className="w-8 text-center" title={result ? result.message : 'Not run yet'}>
                      {result ? <span className={result.passed ? 'text-success' : 'text-failed'}>{result.passed ? '✓' : '✕'}</span> : <span className="text-muted">·</span>}
                    </td>
                    <td className="w-7 text-center">
                      <button type="button" className="px-1 text-muted hover:text-error" aria-label="Remove assertion" onClick={() => setAssertions((l) => l.filter((x) => x.id !== a.id))}>
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setAssertions((l) => [...l, createAssertion()])}>Add assertion</Button>
          <Button variant="ghost" onClick={() => setAssertions((l) => [...l, createAssertion({ source: 'status', operator: 'lessThan', expected: '400' })])}>
            + Status &lt; 400
          </Button>
          <Button variant="ghost" onClick={() => setAssertions((l) => [...l, createAssertion({ source: 'responseTime', operator: 'lessThan', expected: '1000' })])}>
            + Time &lt; 1000 ms
          </Button>
          <Button variant="ghost" onClick={() => setAssertions((l) => [...l, createAssertion({ source: 'contentType', operator: 'contains', expected: 'json' })])}>
            + JSON content type
          </Button>
          <Button variant="ghost" onClick={() => setAssertions((l) => [...l, createAssertion({ source: 'schema', operator: 'isValid', expected: '' })])}>
            + Schema is valid
          </Button>
        </div>
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">Extract variables</h3>
          <span className="text-[0.85em] text-muted">Save values from the response for later requests (request chaining). Names that look sensitive are stored as secrets.</span>
        </div>
        {request.extractions.length > 0 && (
          <table className="mb-2 w-full border-collapse" aria-label="Extractions">
            <tbody>
              {request.extractions.map((x) => {
                const update = (patch: Partial<Extraction>) => setExtractions((list) => list.map((e) => (e.id === x.id ? { ...e, ...patch } : e)));
                return (
                  <tr key={x.id} className={cx(!x.enabled && 'opacity-60')}>
                    <td className="w-7 text-center">
                      <input type="checkbox" checked={x.enabled} onChange={(e) => update({ enabled: e.target.checked })} aria-label="Enabled" />
                    </td>
                    <td className="w-36 p-0.5">
                      <select className="w-full px-1 py-1" value={x.source} aria-label="Source" onChange={(e) => update({ source: e.target.value as ExtractionSource })}>
                        {EXTRACTION_SOURCES.map((s) => (
                          <option key={s} value={s}>
                            {s === 'jsonPath' ? 'JSON path' : s === 'bodyRegex' ? 'Body regex' : s === 'header' ? 'Header' : 'Status code'}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-0.5">
                      <input className="mono w-full px-1.5 py-1 disabled:opacity-50" value={x.expression} disabled={x.source === 'status'} placeholder={EXTRACTION_HINTS[x.source]} aria-label="Expression" onChange={(e) => update({ expression: e.target.value })} />
                    </td>
                    <td className="w-8 text-center text-muted">→</td>
                    <td className="w-44 p-0.5">
                      <input className="mono w-full px-1.5 py-1" value={x.variable} placeholder="variable name" aria-label="Variable name" onChange={(e) => update({ variable: e.target.value.replace(/[{}\s]/g, '') })} />
                    </td>
                    <td className="w-36 p-0.5">
                      <select className="w-full px-1 py-1" value={x.scope} aria-label="Scope" onChange={(e) => update({ scope: e.target.value as VariableScope })}>
                        <option value="environment">Environment</option>
                        <option value="globals">Globals</option>
                        <option value="runtime">Session only</option>
                      </select>
                    </td>
                    <td className="w-7 text-center">
                      <button type="button" className="px-1 text-muted hover:text-error" aria-label="Remove extraction" onClick={() => setExtractions((l) => l.filter((e) => e.id !== x.id))}>
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <Button onClick={() => setExtractions((l) => [...l, createExtraction()])}>Add extraction</Button>
      </section>
    </div>
  );
}
