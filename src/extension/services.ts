// Composition root: creates every service once and wires them together.

import * as vscode from 'vscode';
import { promises as fs } from 'node:fs';
import { JsonFileStore } from '../storage/jsonFileStore';
import {
  BaselineRepository,
  CollectionRepository,
  MonitorRepository,
  SchemaRepository,
  SpecRepository,
  TemplateRepository,
} from '../storage/repositories';
import { HistoryRepository } from '../storage/historyRepository';
import type { SecretStore } from '../storage/secretStore';
import { EnvironmentService } from '../environments/environmentService';
import { SchemaValidator } from '../schema-validator/validator';
import { ScriptSandbox } from '../scripting/sandbox';
import { RequestExecutor } from '../runner/executor';
import { CollectionRunner } from '../runner/collectionRunner';
import { MonitorScheduler } from '../monitoring/scheduler';
import { SecretScrubber } from '../shared/redaction';
import { RedactingLogger } from './logger';
import { VscodeScriptPolicy } from './scriptPolicy';
import { executorConfig, historyConfig } from './config';

class VscodeSecretStore implements SecretStore {
  constructor(private readonly storage: vscode.SecretStorage) {}
  async get(key: string): Promise<string | undefined> {
    return this.storage.get(key);
  }
  async store(key: string, value: string): Promise<void> {
    await this.storage.store(key, value);
  }
  async delete(key: string): Promise<void> {
    await this.storage.delete(key);
  }
}

export class Services implements vscode.Disposable {
  readonly scrubber = new SecretScrubber();
  readonly logger: RedactingLogger;
  readonly store: JsonFileStore;
  readonly secrets: SecretStore;
  readonly environments: EnvironmentService;
  readonly collections: CollectionRepository;
  readonly history: HistoryRepository;
  readonly schemas: SchemaRepository;
  readonly specs: SpecRepository;
  readonly baselines: BaselineRepository;
  readonly templates: TemplateRepository;
  readonly monitors: MonitorRepository;
  readonly validator = new SchemaValidator();
  readonly sandbox = new ScriptSandbox();
  readonly scriptPolicy: VscodeScriptPolicy;
  readonly executor: RequestExecutor;
  readonly runner: CollectionRunner;
  readonly scheduler: MonitorScheduler;

  private constructor(readonly context: vscode.ExtensionContext) {
    this.logger = new RedactingLogger(this.scrubber);
    this.store = new JsonFileStore(context.globalStorageUri.fsPath, (file, reason, quarantinedAs) => {
      this.logger.error(`Ignored corrupt data file ${file} (${reason}). It was kept as ${quarantinedAs}.`);
      void vscode.window.showWarningMessage(
        `API Response Inspector could not read a data file and set it aside: ${quarantinedAs}`,
        'Show Logs',
      ).then((choice) => {
        if (choice) this.logger.show();
      });
    });
    this.secrets = new VscodeSecretStore(context.secrets);
    this.environments = new EnvironmentService(this.store, this.secrets);
    this.collections = new CollectionRepository(this.store);
    this.history = new HistoryRepository(this.store, historyConfig);
    this.schemas = new SchemaRepository(this.store);
    this.specs = new SpecRepository(this.store);
    this.baselines = new BaselineRepository(this.store);
    this.templates = new TemplateRepository(this.store);
    this.monitors = new MonitorRepository(this.store);
    this.scriptPolicy = new VscodeScriptPolicy(context.globalState);
    this.executor = new RequestExecutor({
      environments: this.environments,
      collections: this.collections,
      history: this.history,
      schemas: this.schemas,
      specs: this.specs,
      baselines: this.baselines,
      secrets: this.secrets,
      validator: this.validator,
      sandbox: this.sandbox,
      scriptPolicy: this.scriptPolicy,
      config: executorConfig,
      readFile: (p) => fs.readFile(p),
      logger: this.logger,
      scrubber: this.scrubber,
    });
    this.runner = new CollectionRunner(this.executor, this.environments);
    this.scheduler = new MonitorScheduler(this.executor, this.collections, () => this.monitors.list());
  }

  static async create(context: vscode.ExtensionContext): Promise<Services> {
    const services = new Services(context);
    await fs.mkdir(context.globalStorageUri.fsPath, { recursive: true });
    await Promise.all([
      services.environments.load(),
      services.collections.load(),
      services.history.load(),
      services.schemas.load(),
      services.specs.load(),
      services.baselines.load(),
      services.templates.load(),
      services.monitors.load(),
    ]);
    return services;
  }

  dispose(): void {
    this.scheduler.stopAll();
    this.logger.dispose();
  }
}
