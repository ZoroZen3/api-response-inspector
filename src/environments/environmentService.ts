// Environments, global variables and secret variable handling.
// Secret variable values live only in the SecretStore; the JSON file keeps
// an empty string in their place.

import type { Environment, EnvironmentsState, EnvVariable, VariableScope } from '../shared/models';
import { GLOBALS_ENVIRONMENT_ID } from '../shared/models';
import {
  ENVIRONMENTS_FORMAT,
  EnvironmentsExportFileSchema,
  EnvironmentsStateSchema,
  formatZodError,
  type EnvironmentsExportFile,
} from '../shared/validation';
import { cloneJson, createEnvironment, createEnvironmentsState, createEnvVariable } from '../shared/defaults';
import { Emitter } from '../shared/events';
import { newId } from '../shared/ids';
import { isSensitiveName } from '../shared/redaction';
import type { JsonFileStore } from '../storage/jsonFileStore';
import { secretKeys, type SecretStore } from '../storage/secretStore';

const FILE = 'environments.json';

export class EnvironmentService {
  private state: EnvironmentsState = createEnvironmentsState();
  private loaded: Promise<void> | null = null;
  private readonly changed = new Emitter<void>();
  readonly onDidChange = this.changed.event;
  /** Session-only variables set by extractions/scripts with scope "runtime". */
  readonly runtime = new Map<string, string>();

  constructor(
    private readonly store: JsonFileStore,
    private readonly secrets: SecretStore,
  ) {}

  load(): Promise<void> {
    if (!this.loaded) {
      this.loaded = (async () => {
        this.state = (await this.store.read(FILE, EnvironmentsStateSchema)) ?? createEnvironmentsState();
        if (this.state.activeEnvironmentId && !this.state.environments.some((e) => e.id === this.state.activeEnvironmentId)) {
          this.state.activeEnvironmentId = null;
        }
      })();
    }
    return this.loaded;
  }

  getState(): EnvironmentsState {
    return cloneJson(this.state);
  }

  list(): Environment[] {
    return cloneJson(this.state.environments);
  }

  getActive(): Environment | null {
    const env = this.state.environments.find((e) => e.id === this.state.activeEnvironmentId);
    return env ? cloneJson(env) : null;
  }

  get(id: string): Environment | undefined {
    const env = this.find(id);
    return env ? cloneJson(env) : undefined;
  }

  private find(id: string): Environment | undefined {
    if (id === GLOBALS_ENVIRONMENT_ID) return this.state.globals;
    return this.state.environments.find((e) => e.id === id);
  }

  private require(id: string): Environment {
    const env = this.find(id);
    if (!env) throw new Error('Environment not found.');
    return env;
  }

  private async save(): Promise<void> {
    await this.store.write(FILE, this.state);
    this.changed.fire();
  }

  async setActive(id: string | null): Promise<void> {
    if (id !== null && !this.state.environments.some((e) => e.id === id)) throw new Error('Environment not found.');
    this.state.activeEnvironmentId = id;
    await this.save();
  }

  async create(name: string, baseUrl = ''): Promise<Environment> {
    const env = createEnvironment(name.trim() || 'Environment', baseUrl);
    this.state.environments.push(env);
    if (this.state.environments.length === 1) this.state.activeEnvironmentId = env.id;
    await this.save();
    return cloneJson(env);
  }

  async rename(id: string, name: string): Promise<void> {
    this.require(id).name = name.trim() || 'Environment';
    await this.save();
  }

  async setBaseUrl(id: string, baseUrl: string): Promise<void> {
    this.require(id).baseUrl = baseUrl.trim();
    await this.save();
  }

  async duplicate(id: string): Promise<Environment> {
    const source = this.require(id);
    const copy: Environment = { ...cloneJson(source), id: newId(), name: `${source.name} (copy)` };
    copy.variables = copy.variables.map((v) => ({ ...v, id: newId() }));
    for (let i = 0; i < source.variables.length; i++) {
      const from = source.variables[i]!;
      if (!from.secret) continue;
      const value = await this.secrets.get(secretKeys.envVariable(source.id, from.id));
      if (value !== undefined) await this.secrets.store(secretKeys.envVariable(copy.id, copy.variables[i]!.id), value);
    }
    this.state.environments.push(copy);
    await this.save();
    return cloneJson(copy);
  }

  async delete(id: string): Promise<void> {
    const env = this.require(id);
    if (id === GLOBALS_ENVIRONMENT_ID) throw new Error('Globals cannot be deleted.');
    for (const v of env.variables) {
      if (v.secret) await this.secrets.delete(secretKeys.envVariable(env.id, v.id));
    }
    this.state.environments = this.state.environments.filter((e) => e.id !== id);
    if (this.state.activeEnvironmentId === id) this.state.activeEnvironmentId = null;
    await this.save();
  }

  async addVariable(envId: string, key: string, value: string, secret: boolean): Promise<EnvVariable> {
    const env = this.require(envId);
    const variable = createEnvVariable(key.trim(), value, secret);
    if (secret) await this.secrets.store(secretKeys.envVariable(env.id, variable.id), value);
    env.variables.push(variable);
    await this.save();
    return { ...variable };
  }

  async setVariableValue(envId: string, varId: string, value: string): Promise<void> {
    const env = this.require(envId);
    const variable = env.variables.find((v) => v.id === varId);
    if (!variable) throw new Error('Variable not found.');
    if (variable.secret) {
      await this.secrets.store(secretKeys.envVariable(env.id, variable.id), value);
    } else {
      variable.value = value;
    }
    await this.save();
  }

  async renameVariable(envId: string, varId: string, key: string): Promise<void> {
    const variable = this.require(envId).variables.find((v) => v.id === varId);
    if (!variable) throw new Error('Variable not found.');
    variable.key = key.trim();
    await this.save();
  }

  async toggleVariable(envId: string, varId: string): Promise<void> {
    const variable = this.require(envId).variables.find((v) => v.id === varId);
    if (!variable) throw new Error('Variable not found.');
    variable.enabled = !variable.enabled;
    await this.save();
  }

  /** Moves a value between the JSON file and the SecretStore. */
  async setVariableSecret(envId: string, varId: string, secret: boolean): Promise<void> {
    const env = this.require(envId);
    const variable = env.variables.find((v) => v.id === varId);
    if (!variable || variable.secret === secret) return;
    const key = secretKeys.envVariable(env.id, variable.id);
    if (secret) {
      await this.secrets.store(key, variable.value);
      variable.value = '';
    } else {
      variable.value = (await this.secrets.get(key)) ?? '';
      await this.secrets.delete(key);
    }
    variable.secret = secret;
    await this.save();
  }

  async deleteVariable(envId: string, varId: string): Promise<void> {
    const env = this.require(envId);
    const variable = env.variables.find((v) => v.id === varId);
    if (!variable) return;
    if (variable.secret) await this.secrets.delete(secretKeys.envVariable(env.id, variable.id));
    env.variables = env.variables.filter((v) => v.id !== varId);
    await this.save();
  }

  async getVariableValue(envId: string, varId: string): Promise<string | undefined> {
    const env = this.find(envId);
    const variable = env?.variables.find((v) => v.id === varId);
    if (!env || !variable) return undefined;
    return variable.secret ? await this.secrets.get(secretKeys.envVariable(env.id, variable.id)) : variable.value;
  }

  /** Enabled variables of an environment with secret values filled in. */
  async resolveValues(envId: string | null): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (envId === null) return map;
    const env = this.find(envId);
    if (!env) return map;
    if (env.baseUrl && env.id !== GLOBALS_ENVIRONMENT_ID) map.set('baseUrl', env.baseUrl);
    for (const v of env.variables) {
      if (!v.enabled || v.key === '') continue;
      const value = v.secret ? await this.secrets.get(secretKeys.envVariable(env.id, v.id)) : v.value;
      if (value !== undefined) map.set(v.key, value);
    }
    return map;
  }

  /** Secret values of the active environment and globals (for log scrubbing). */
  async activeSecretValues(): Promise<string[]> {
    const out: string[] = [];
    for (const env of [this.state.globals, ...this.state.environments.filter((e) => e.id === this.state.activeEnvironmentId)]) {
      for (const v of env.variables) {
        if (!v.secret) continue;
        const value = await this.secrets.get(secretKeys.envVariable(env.id, v.id));
        if (value) out.push(value);
      }
    }
    return out;
  }

  /**
   * Sets a variable by name (used by extractions and scripts). Updates the
   * existing variable (keeping its secret flag) or creates a new one.
   * Scope "environment" falls back to globals when no environment is active.
   */
  async setByName(scope: VariableScope, name: string, value: string): Promise<{ scope: VariableScope; environmentName?: string }> {
    if (scope === 'runtime') {
      this.runtime.set(name, value);
      return { scope };
    }
    const target = scope === 'environment' ? (this.find(this.state.activeEnvironmentId ?? '') ?? this.state.globals) : this.state.globals;
    const existing = target.variables.find((v) => v.key === name);
    if (existing) {
      if (existing.secret) await this.secrets.store(secretKeys.envVariable(target.id, existing.id), value);
      else existing.value = value;
      existing.enabled = true;
    } else {
      const secret = isSensitiveName(name);
      const variable = createEnvVariable(name, value, secret);
      if (secret) await this.secrets.store(secretKeys.envVariable(target.id, variable.id), value);
      target.variables.push(variable);
    }
    await this.save();
    return { scope: target.id === GLOBALS_ENVIRONMENT_ID ? 'globals' : 'environment', environmentName: target.name };
  }

  /** Exports environments without secret values. */
  exportEnvironments(ids: string[], includeGlobals: boolean): { file: EnvironmentsExportFile; secretsOmitted: string[] } {
    const secretsOmitted: string[] = [];
    const strip = (env: Environment): Environment => ({
      ...cloneJson(env),
      variables: env.variables.map((v) => {
        if (v.secret) secretsOmitted.push(`${env.name}: ${v.key}`);
        return { ...v, value: v.secret ? '' : v.value };
      }),
    });
    const file: EnvironmentsExportFile = {
      format: ENVIRONMENTS_FORMAT,
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      environments: this.state.environments.filter((e) => ids.includes(e.id)).map(strip),
      ...(includeGlobals ? { globals: strip(this.state.globals) } : {}),
    };
    return { file, secretsOmitted };
  }

  /**
   * Imports environments from this extension's format, a Postman environment,
   * or a bare state file. Imported environments always get new ids.
   * Postman "secret" values are moved to the SecretStore.
   */
  async importEnvironments(text: string): Promise<{ imported: string[]; warnings: string[] }> {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (err) {
      throw new Error(`The file is not valid JSON: ${(err as Error).message}`, { cause: err });
    }
    const warnings: string[] = [];
    const incoming: Array<{ env: Environment; secretValues: Map<string, string> }> = [];
    const rec = data as Record<string, unknown>;

    if (rec && rec.format === ENVIRONMENTS_FORMAT) {
      const parsed = EnvironmentsExportFileSchema.safeParse(data);
      if (!parsed.success) throw new Error(`The environments file is invalid: ${formatZodError(parsed.error)}`);
      for (const env of parsed.data.environments) incoming.push({ env, secretValues: new Map() });
      if (parsed.data.globals) {
        for (const v of parsed.data.globals.variables) {
          if (!this.state.globals.variables.some((g) => g.key === v.key)) {
            this.state.globals.variables.push({ ...v, id: newId(), value: v.secret ? '' : v.value });
          }
        }
      }
      if ([...parsed.data.environments, ...(parsed.data.globals ? [parsed.data.globals] : [])].some((e) => e.variables.some((v) => v.secret))) {
        warnings.push('Secret variables were imported without values. Set them in the Environments view.');
      }
    } else if (rec && typeof rec.name === 'string' && Array.isArray(rec.values)) {
      // Postman environment
      const env = createEnvironment(rec.name);
      const secretValues = new Map<string, string>();
      for (const raw of rec.values as Array<Record<string, unknown>>) {
        if (!raw || typeof raw.key !== 'string') continue;
        const value = typeof raw.value === 'string' ? raw.value : raw.value == null ? '' : String(raw.value);
        const secret = raw.type === 'secret' || isSensitiveName(raw.key);
        const variable = createEnvVariable(raw.key, value, secret);
        variable.enabled = raw.enabled !== false;
        if (secret) secretValues.set(variable.id, value);
        env.variables.push(variable);
      }
      incoming.push({ env, secretValues });
      if (secretValues.size > 0) warnings.push(`${secretValues.size} sensitive value(s) were moved to VS Code secure storage.`);
    } else {
      const parsed = EnvironmentsStateSchema.safeParse(data);
      if (!parsed.success || parsed.data.environments.length === 0) {
        throw new Error('Unrecognised file. Expected an API Response Inspector environments file or a Postman environment.');
      }
      for (const env of parsed.data.environments) incoming.push({ env, secretValues: new Map() });
    }

    const imported: string[] = [];
    for (const { env, secretValues } of incoming) {
      const fresh: Environment = { ...env, id: newId(), variables: [] };
      for (const v of env.variables) {
        const nv = { ...v, id: newId() };
        const secretValue = secretValues.get(v.id);
        if (nv.secret && secretValue !== undefined) {
          await this.secrets.store(secretKeys.envVariable(fresh.id, nv.id), secretValue);
        }
        if (nv.secret) nv.value = '';
        fresh.variables.push(nv);
      }
      if (this.state.environments.some((e) => e.name === fresh.name)) fresh.name = `${fresh.name} (imported)`;
      this.state.environments.push(fresh);
      imported.push(fresh.name);
    }
    await this.save();
    return { imported, warnings };
  }
}
