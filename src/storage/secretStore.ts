// Abstraction over VS Code SecretStorage so the core stays testable.

export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  store(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export class InMemorySecretStore implements SecretStore {
  readonly data = new Map<string, string>();

  async get(key: string): Promise<string | undefined> {
    return this.data.get(key);
  }

  async store(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

const PREFIX = 'apiInspector';

export type AuthSecretField = 'token' | 'password' | 'apiKey' | `header:${string}`;

export const secretKeys = {
  auth(ownerId: string, field: AuthSecretField): string {
    return `${PREFIX}:auth:${ownerId}:${field}`;
  },
  envVariable(environmentId: string, variableId: string): string {
    return `${PREFIX}:env:${environmentId}:${variableId}`;
  },
};
