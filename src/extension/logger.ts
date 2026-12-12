import * as vscode from 'vscode';
import type { Logger } from '../runner/executor';
import type { SecretScrubber } from '../shared/redaction';

/** Log output channel that scrubs every known secret before writing. */
export class RedactingLogger implements Logger, vscode.Disposable {
  private readonly channel: vscode.LogOutputChannel;

  constructor(private readonly scrubber: SecretScrubber) {
    this.channel = vscode.window.createOutputChannel('API Response Inspector', { log: true });
  }

  info(message: string): void {
    this.channel.info(this.scrubber.scrub(message));
  }
  warn(message: string): void {
    this.channel.warn(this.scrubber.scrub(message));
  }
  error(message: string): void {
    this.channel.error(this.scrubber.scrub(message));
  }
  debug(message: string): void {
    this.channel.debug(this.scrubber.scrub(message));
  }
  show(): void {
    this.channel.show(true);
  }
  dispose(): void {
    this.channel.dispose();
  }
}
