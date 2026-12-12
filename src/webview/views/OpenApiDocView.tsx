// Documentation for one OpenAPI operation.

import type { OpenApiDocInit } from '../../shared/messages';
import type { OasMediaType, OperationInfo } from '../../openapi/operations';
import { post, useHostMessages } from '../vscode';
import type { CommonOutbound } from '../../shared/messages';
import { Badge, Button, MethodBadge, Notice, pushToast } from '../components/ui';

type Schema = Record<string, unknown>;

function typeLabel(s: Schema | undefined): string {
  if (!s) return 'any';
  const circular = s['x-circular-ref'] ?? s.$ref;
  if (typeof circular === 'string') return `→ ${circular.split('/').pop()} (recursive)`;
  const t = s.type;
  let base = Array.isArray(t) ? t.join(' | ') : typeof t === 'string' ? t : s.properties ? 'object' : s.items ? 'array' : s.oneOf ? 'oneOf' : s.anyOf ? 'anyOf' : s.allOf ? 'allOf' : 'any';
  if (base === 'array' && s.items && typeof s.items === 'object') base = `${typeLabel(s.items as Schema)}[]`;
  if (typeof s.format === 'string') base += ` (${s.format})`;
  if (s.nullable === true) base += ' | null';
  return base;
}

function hasNested(p: Schema): boolean {
  const items = p.items && typeof p.items === 'object' ? (p.items as Schema) : undefined;
  return !!(p.properties || items?.properties || p.oneOf || p.anyOf || p.allOf);
}

function SchemaTree({ schema, depth = 0 }: { schema: Schema | undefined; depth?: number }) {
  if (!schema) return <span className="text-muted">No schema</span>;
  const target = schema.type === 'array' && schema.items && typeof schema.items === 'object' ? (schema.items as Schema) : schema;
  const variants = (['oneOf', 'anyOf', 'allOf'] as const).find((k) => Array.isArray(target[k]));
  const props = target.properties && typeof target.properties === 'object' ? (target.properties as Record<string, Schema>) : null;
  const required = new Set(Array.isArray(target.required) ? (target.required as string[]) : []);
  if (depth > 5) return <span className="text-muted">…</span>;
  return (
    <div className="flex flex-col gap-0.5">
      {depth === 0 && <span className="mono text-muted">{typeLabel(schema)}</span>}
      {Array.isArray(target.enum) && <span className="text-[0.9em] text-muted">one of: {(target.enum as unknown[]).map((v) => JSON.stringify(v)).join(', ')}</span>}
      {variants && (
        <div className="border-l border-border pl-3">
          <span className="text-[0.85em] text-muted">{variants}</span>
          {(target[variants] as Schema[]).map((v, i) => (
            <div key={i} className="mt-1">
              <SchemaTree schema={v} depth={depth + 1} />
            </div>
          ))}
        </div>
      )}
      {props && (
        <ul className="flex flex-col gap-1 border-l border-border pl-3">
          {Object.entries(props).map(([name, p]) => (
            <li key={name}>
              <span className="mono font-semibold">{name}</span>
              {required.has(name) && <span className="text-error" title="required"> *</span>}
              <span className="mono ml-2 text-muted">{typeLabel(p)}</span>
              {p.deprecated === true && <span className="ml-2 text-warning">deprecated</span>}
              {typeof p.description === 'string' && <div className="text-[0.9em] text-muted">{p.description}</div>}
              {hasNested(p) && <SchemaTree schema={p} depth={depth + 1} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Media({ media }: { media: OasMediaType[] }) {
  if (media.length === 0) return <span className="text-muted">No content</span>;
  return (
    <div className="flex flex-col gap-3">
      {media.map((m) => (
        <div key={m.contentType}>
          <div className="mono mb-1 text-[0.9em]">{m.contentType}</div>
          <SchemaTree schema={m.schema} />
          {m.example !== undefined && (
            <details className="mt-1">
              <summary className="cursor-pointer text-[0.9em] text-muted">Example</summary>
              <pre className="mono m-0 max-h-72 overflow-auto rounded-[2px] bg-code p-2">{JSON.stringify(m.example, null, 2)}</pre>
            </details>
          )}
        </div>
      ))}
    </div>
  );
}

export function OpenApiDocView({ init }: { init: OpenApiDocInit }) {
  useHostMessages<CommonOutbound>((msg) => {
    if (msg.type === 'notify') pushToast(msg.level, msg.message);
  });
  const op = init.operation as OperationInfo;
  return (
    <div className="h-full overflow-auto p-5 scroll-thin">
      <div className="mx-auto flex max-w-4xl flex-col gap-5">
        <header className="flex flex-col gap-2">
          <div className="text-[0.9em] text-muted">
            {init.specTitle} · OpenAPI {init.specVersion}
            {init.serverUrl ? ` · ${init.serverUrl}` : ''}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <MethodBadge method={op.method} />
            <span className="mono text-[1.15em] font-semibold break-all">{op.path}</span>
            {op.deprecated && <Badge tone="warning">deprecated</Badge>}
            <Button variant="primary" className="ml-auto" onClick={() => post({ type: 'createRequest' })}>
              Create Request
            </Button>
          </div>
          {op.summary && <h1 className="text-[1.1em]">{op.summary}</h1>}
          {op.description && <p className="whitespace-pre-wrap text-muted">{op.description}</p>}
          {op.operationId && (
            <div className="text-[0.85em] text-muted">
              operationId: <span className="mono">{op.operationId}</span>
            </div>
          )}
        </header>

        {op.security.length > 0 && (
          <section>
            <h2 className="mb-1 font-semibold">Security</h2>
            <ul className="list-disc pl-5">
              {op.security.map((s) => (
                <li key={s.name}>
                  <span className="mono">{s.name}</span> <span className="text-muted">({[s.type, s.scheme, s.in && `in ${s.in}`, s.paramName].filter(Boolean).join(', ')})</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h2 className="mb-1 font-semibold">Parameters</h2>
          {op.parameters.length === 0 ? (
            <p className="text-muted">None</p>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border text-[0.85em] text-muted">
                  <th className="py-1 pr-3 font-normal">Name</th>
                  <th className="py-1 pr-3 font-normal">In</th>
                  <th className="py-1 pr-3 font-normal">Type</th>
                  <th className="py-1 font-normal">Description</th>
                </tr>
              </thead>
              <tbody>
                {op.parameters.map((p) => (
                  <tr key={`${p.in}:${p.name}`} className="border-b border-border align-top">
                    <td className="mono py-1 pr-3">
                      {p.name}
                      {p.required && <span className="text-error" title="required"> *</span>}
                    </td>
                    <td className="py-1 pr-3">{p.in}</td>
                    <td className="mono py-1 pr-3 text-muted">{typeLabel(p.schema)}</td>
                    <td className="py-1">
                      {p.deprecated && <span className="text-warning">deprecated · </span>}
                      {p.description}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {op.requestBody && (
          <section>
            <h2 className="mb-1 font-semibold">
              Request body {op.requestBody.required && <span className="text-[0.85em] font-normal text-error">required</span>}
            </h2>
            {op.requestBody.description && <p className="mb-2 text-muted">{op.requestBody.description}</p>}
            <Media media={op.requestBody.content} />
          </section>
        )}

        <section>
          <h2 className="mb-1 font-semibold">Responses</h2>
          {op.responses.length === 0 && <Notice tone="warning">The operation documents no responses.</Notice>}
          <div className="flex flex-col gap-4">
            {op.responses.map((r) => (
              <div key={r.status} className="border-l-2 border-border pl-3">
                <div className="mb-1">
                  <span className="mono font-semibold">{r.status}</span> <span className="text-muted">{r.description}</span>
                </div>
                <Media media={r.content} />
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
