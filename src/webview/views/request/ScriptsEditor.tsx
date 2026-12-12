import type { ApiRequest } from '../../../shared/models';
import type { RequestViewState } from '../../../shared/messages';
import { CodeEditor } from '../../components/CodeEditor';
import { Button, Notice } from '../../components/ui';
import type { RequestEditorProps } from './RequestEditor';

const PRE_EXAMPLE = `// Runs before the request is sent.
ai.request.headers.set('X-Request-Id', String(Date.now()));
ai.variables.set('startedAt', new Date().toISOString(), 'runtime');
`;

const POST_EXAMPLE = `// Runs after the response arrives.
ai.test('status is 200', () => {
  ai.expect(ai.response.status).toBe(200);
});
const body = ai.response.json();
if (body.token) ai.variables.set('token', body.token);
`;

export function ScriptsEditor({ request, change, allowed }: { request: ApiRequest; change: RequestEditorProps['change']; allowed: RequestViewState['scriptsAllowed'] }) {
  const set = (key: 'preRequest' | 'postResponse', value: string) => change((r) => ({ ...r, scripts: { ...r.scripts, [key]: value } }));
  return (
    <div className="flex flex-col gap-4">
      {!allowed.trusted && <Notice tone="warning">This workspace is not trusted, so scripts will not run. Trust the workspace to use scripts.</Notice>}
      {allowed.trusted && !allowed.enabled && (
        <Notice tone="warning">
          Scripts are turned off by the <code>apiInspector.scripts.enabled</code> setting.
        </Notice>
      )}
      <Notice tone="info">
        Scripts run in an isolated QuickJS sandbox with no network, file system or VS Code access, and with memory and time limits. Before a script first runs you are asked to approve its exact text; changing the script asks again.
      </Notice>
      {(['preRequest', 'postResponse'] as const).map((key) => (
        <section key={key} className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold">{key === 'preRequest' ? 'Pre-request script' : 'Post-response script'}</h3>
            {request.scripts[key].trim() === '' && (
              <Button variant="ghost" className="ml-auto text-[0.85em]" onClick={() => set(key, key === 'preRequest' ? PRE_EXAMPLE : POST_EXAMPLE)}>
                Insert example
              </Button>
            )}
          </div>
          <CodeEditor value={request.scripts[key]} onChange={(v) => set(key, v)} language="javascript" label={key === 'preRequest' ? 'Pre-request script' : 'Post-response script'} minRows={6} />
        </section>
      ))}
      <details className="text-[0.9em]">
        <summary className="cursor-pointer text-muted">Script API reference</summary>
        <div className="mono mt-2 flex flex-col gap-1 rounded-[2px] bg-code p-3 whitespace-pre-wrap">
          {[
            'ai.request.method / url / body          read; writable in pre-request scripts',
            'ai.request.headers.get(name) / has(name) / list() / toObject()',
            'ai.request.headers.set(name, value) / remove(name)   pre-request only',
            'ai.response.status / statusText / time / size',
            'ai.response.text() / json() / headers.get(name)',
            "ai.variables.get(name) / has(name)",
            "ai.variables.set(name, value, scope?)    scope: 'environment' (default), 'globals', 'runtime'",
            'ai.test(name, () => { ... })',
            'ai.expect(value).toBe / toEqual / toContain / toMatch / toBeGreaterThan / toBeLessThan /',
            '  toHaveProperty / toHaveLength / toBeType / toBeTruthy / toBeNull / not.…',
            'console.log(...)                        shown in the response’s Tests tab',
          ].join('\n')}
        </div>
      </details>
    </div>
  );
}
