// Applies authentication to a request. Secret values are read from the
// SecretStore at send time and never stored on the request itself.

import type { AuthConfig, HttpHeader } from '../shared/models';
import { MASK, isOnlyVariableReferences } from '../shared/redaction';
import type { SecretFieldState } from '../shared/models';
import { secretKeys, type AuthSecretField, type SecretStore } from '../storage/secretStore';
import type { VariableResolver } from '../environments/variables';

export interface AuthOwner {
  ownerId: string;
  auth: AuthConfig;
}

/**
 * Walks from the request up through folders to the collection and returns
 * the first auth configuration that is not `inherit`. `chain[0]` is the
 * request, the last element is the collection.
 */
export function resolveEffectiveAuth(chain: readonly AuthOwner[]): AuthOwner {
  for (const owner of chain) {
    if (owner.auth.type !== 'inherit') return owner;
  }
  return { ownerId: chain[0]?.ownerId ?? '', auth: { type: 'none' } };
}

/** The secret fields an auth configuration uses. */
export function authSecretFields(auth: AuthConfig): AuthSecretField[] {
  switch (auth.type) {
    case 'bearer':
      return ['token'];
    case 'basic':
      return ['password'];
    case 'apiKey':
      return ['apiKey'];
    case 'custom':
      return auth.headers.map((h) => `header:${h.id}` as const);
    default:
      return [];
  }
}

export interface AppliedAuth {
  headers: HttpHeader[];
  query: Array<{ key: string; value: string }>;
  /** Resolved secret values, so callers can scrub them from logs. */
  secretValues: string[];
  warnings: string[];
  unresolved: string[];
}

export async function applyAuth(
  owner: AuthOwner,
  secrets: SecretStore,
  resolver: VariableResolver,
): Promise<AppliedAuth> {
  const result: AppliedAuth = { headers: [], query: [], secretValues: [], warnings: [], unresolved: [] };
  const { auth, ownerId } = owner;

  const readSecret = async (field: AuthSecretField, label: string): Promise<string | undefined> => {
    const raw = await secrets.get(secretKeys.auth(ownerId, field));
    if (raw === undefined || raw === '') {
      result.warnings.push(`${label} is not set.`);
      return undefined;
    }
    const sub = resolver.substitute(raw);
    result.unresolved.push(...sub.unresolved);
    result.secretValues.push(sub.text);
    return sub.text;
  };
  const sub = (text: string): string => {
    const s = resolver.substitute(text);
    result.unresolved.push(...s.unresolved);
    return s.text;
  };

  switch (auth.type) {
    case 'none':
    case 'inherit':
      break;
    case 'bearer': {
      const token = await readSecret('token', 'Bearer token');
      if (token !== undefined) {
        const prefix = auth.prefix.trim();
        result.headers.push({ name: 'Authorization', value: prefix ? `${prefix} ${token}` : token });
      }
      break;
    }
    case 'basic': {
      const username = sub(auth.username);
      const password = (await readSecret('password', 'Basic auth password')) ?? '';
      if (username === '' && password === '') break;
      const encoded = Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
      result.secretValues.push(encoded);
      result.headers.push({ name: 'Authorization', value: `Basic ${encoded}` });
      break;
    }
    case 'apiKey': {
      const name = sub(auth.name).trim();
      if (name === '') {
        result.warnings.push('API key name is empty.');
        break;
      }
      const value = await readSecret('apiKey', 'API key value');
      if (value === undefined) break;
      if (auth.in === 'header') result.headers.push({ name, value });
      else result.query.push({ key: name, value });
      break;
    }
    case 'custom': {
      for (const header of auth.headers) {
        if (!header.enabled || header.name.trim() === '') continue;
        const value = await readSecret(`header:${header.id}`, `Value of header "${header.name}"`);
        if (value !== undefined) result.headers.push({ name: sub(header.name).trim(), value });
      }
      break;
    }
  }
  return result;
}

/** Builds the UI-safe description of a stored secret value. */
export function describeSecret(value: string | undefined): SecretFieldState {
  if (value === undefined || value === '') return { isSet: false, display: '' };
  if (isOnlyVariableReferences(value)) return { isSet: true, display: value };
  return { isSet: true, display: MASK };
}

/** Copies auth secrets from one owner to another (used by duplication). */
export async function copyAuthSecrets(
  secrets: SecretStore,
  fromOwner: string,
  fromAuth: AuthConfig,
  toOwner: string,
  toAuth: AuthConfig,
): Promise<void> {
  const fromFields = authSecretFields(fromAuth);
  const toFields = authSecretFields(toAuth);
  for (let i = 0; i < fromFields.length && i < toFields.length; i++) {
    const value = await secrets.get(secretKeys.auth(fromOwner, fromFields[i]!));
    if (value !== undefined) await secrets.store(secretKeys.auth(toOwner, toFields[i]!), value);
  }
}

export async function deleteAuthSecrets(secrets: SecretStore, ownerId: string, auth: AuthConfig): Promise<void> {
  for (const field of authSecretFields(auth)) {
    await secrets.delete(secretKeys.auth(ownerId, field));
  }
}
