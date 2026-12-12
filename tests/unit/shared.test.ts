import { describe, expect, it } from 'vitest';
import { formatPath, pointerToPath, queryJsonPath, parseJsonPath, JsonPathError } from '../../src/shared/jsonPath';
import { isOnlyVariableReferences, isSensitiveName, redactHeaders, redactUrl, SecretScrubber, REDACTED } from '../../src/shared/redaction';
import { buildDisplayUrl, buildQueryString, encodeQueryComponent, syncParamsFromUrl } from '../../src/shared/urlParams';
import { VariableResolver, findVariables } from '../../src/environments/variables';
import { createKeyValue } from '../../src/shared/defaults';
import { formatBytes, formatDuration } from '../../src/shared/format';

describe('jsonPath', () => {
  const data = {
    data: { items: [{ id: 1, tags: ['a'] }, { id: 2, tags: [] }], 'odd key': true },
    meta: { total: 2 },
  };

  it('formats canonical paths', () => {
    expect(formatPath(['data', 'items', 0, 'id'])).toBe('$.data.items[0].id');
    expect(formatPath(['odd key'])).toBe('$["odd key"]');
    expect(pointerToPath('/data/items/0/id')).toBe('$.data.items[0].id');
    expect(pointerToPath('/a~1b/c~0d')).toBe('$["a/b"]["c~d"]');
    expect(pointerToPath('')).toBe('$');
  });

  it('queries children, indexes, wildcards and recursive descent', () => {
    expect(queryJsonPath(data, '$.data.items[0].id')).toEqual([1]);
    expect(queryJsonPath(data, '$.data.items[-1].id')).toEqual([2]);
    expect(queryJsonPath(data, '$.data.items[*].id')).toEqual([1, 2]);
    expect(queryJsonPath(data, '$..id')).toEqual([1, 2]);
    expect(queryJsonPath(data, "$.data['odd key']")).toEqual([true]);
    expect(queryJsonPath(data, '$.data.items.length')).toEqual([2]);
    expect(queryJsonPath(data, '$.missing')).toEqual([]);
    expect(queryJsonPath(data, '$')).toEqual([data]);
  });

  it('rejects invalid paths', () => {
    expect(() => parseJsonPath('data.x')).toThrow(JsonPathError);
    expect(() => parseJsonPath('$.a[')).toThrow(JsonPathError);
  });
});

describe('redaction', () => {
  it('identifies sensitive names', () => {
    for (const name of ['Authorization', 'Cookie', 'X-API-Key', 'x-auth-token', 'client_secret', 'password']) {
      expect(isSensitiveName(name)).toBe(true);
    }
    for (const name of ['Content-Type', 'Accept', 'X-Request-Id']) {
      expect(isSensitiveName(name)).toBe(false);
    }
  });

  it('treats pure variable references as safe', () => {
    expect(isOnlyVariableReferences('{{token}}')).toBe(true);
    expect(isOnlyVariableReferences('Bearer {{token}}')).toBe(true);
    expect(isOnlyVariableReferences('Bearer abc{{token}}')).toBe(false);
    expect(isOnlyVariableReferences('plain')).toBe(false);
  });

  it('redacts header values and URLs', () => {
    expect(redactHeaders([{ name: 'Authorization', value: 'Bearer abc' }, { name: 'Accept', value: '*/*' }])).toEqual([
      { name: 'Authorization', value: REDACTED },
      { name: 'Accept', value: '*/*' },
    ]);
    expect(redactHeaders([{ name: 'Authorization', value: 'Bearer {{token}}' }])[0]!.value).toBe('Bearer {{token}}');
    expect(redactUrl('https://user:pw@api.test/x?api_key=123&page=2')).toBe(`https://${REDACTED}@api.test/x?api_key=${REDACTED}&page=2`);
  });

  it('scrubs known secrets from text', () => {
    const scrubber = new SecretScrubber();
    scrubber.add('super-secret');
    scrubber.add('ab'); // too short, ignored
    expect(scrubber.scrub('token=super-secret; ab')).toBe(`token=${REDACTED}; ab`);
  });

  it('scrubs the percent-encoded form of a secret', () => {
    const scrubber = new SecretScrubber();
    scrubber.add('a b/c&d');
    expect(scrubber.scrub('https://x.test/a%20b%2Fc%26d?q=1')).toBe(`https://x.test/${REDACTED}?q=1`);
  });
});

describe('urlParams', () => {
  it('parses params out of the URL bar and keeps disabled rows', () => {
    const disabled = { ...createKeyValue('off', '1'), enabled: false };
    const result = syncParamsFromUrl('https://api.test/users?page=2&q={{term}}#top', [disabled]);
    expect(result.url).toBe('https://api.test/users#top');
    expect(result.params.map((p) => [p.key, p.value, p.enabled])).toEqual([
      ['page', '2', true],
      ['q', '{{term}}', true],
      ['off', '1', false],
    ]);
    expect(buildDisplayUrl(result.url, result.params)).toBe('https://api.test/users?page=2&q={{term}}#top');
  });

  it('reuses ids of matching rows', () => {
    const existing = [createKeyValue('a', '1')];
    const result = syncParamsFromUrl('http://x/?a=2', existing);
    expect(result.params[0]!.id).toBe(existing[0]!.id);
    expect(result.params[0]!.value).toBe('2');
  });

  it('encodes without double-encoding', () => {
    expect(encodeQueryComponent('hello world')).toBe('hello%20world');
    expect(encodeQueryComponent('a%20b')).toBe('a%20b');
    expect(encodeQueryComponent('a&b=c+d#e')).toBe('a%26b%3Dc%2Bd%23e');
    expect(encodeQueryComponent('café')).toBe('caf%C3%A9');
    expect(encodeQueryComponent('100%')).toBe('100%25');
    expect(buildQueryString([{ key: 'a', value: '1' }, { key: 'flag', value: '' }])).toBe('a=1&flag');
  });
});

describe('variables', () => {
  const resolver = new VariableResolver([
    { name: 'runtime', values: new Map([['token', 'runtime-token']]) },
    { name: 'environment', values: new Map([['token', 'env-token'], ['host', 'api.test'], ['url', 'https://{{host}}/v1']]) },
    { name: 'globals', values: new Map([['g', 'global']]) },
  ]);

  it('applies precedence and nested references', () => {
    expect(resolver.substitute('{{token}}').text).toBe('runtime-token');
    expect(resolver.substitute('{{url}}/users?g={{ g }}').text).toBe('https://api.test/v1/users?g=global');
    expect(resolver.sourceOf('host')).toBe('environment');
  });

  it('reports unresolved variables and survives cycles', () => {
    const r = resolver.substitute('{{missing}} and {{host}}');
    expect(r.text).toBe('{{missing}} and api.test');
    expect(r.unresolved).toEqual(['missing']);
    const cyclic = new VariableResolver([{ name: 'e', values: new Map([['a', '{{b}}'], ['b', '{{a}}']]) }]);
    expect(cyclic.substitute('{{a}}').unresolved.length).toBeGreaterThan(0);
  });

  it('provides dynamic variables', () => {
    expect(resolver.substitute('{{$guid}}').text).toMatch(/^[0-9a-f-]{36}$/);
    expect(Number(resolver.substitute('{{$timestamp}}').text)).toBeGreaterThan(1_600_000_000);
    expect(findVariables('{{a}} {{ b }} {{a}}')).toEqual(['a', 'b']);
  });
});

describe('format', () => {
  it('formats bytes and durations', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.50 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.00 MB');
    expect(formatDuration(12.3)).toBe('12 ms');
    expect(formatDuration(1500)).toBe('1.50 s');
    expect(formatDuration(null)).toBe('—');
  });
});
