import { ConsoleLogger, Injectable } from '@nestjs/common';
import { getCurrentRequestId } from './request-context.middleware';

@Injectable()
export class StructuredLoggerService extends ConsoleLogger {
  private readonly useJson: boolean;

  constructor() {
    super();
    this.useJson =
      process.env.LOG_FORMAT === 'json' ||
      (process.env.NODE_ENV === 'production' && process.env.LOG_FORMAT !== 'text');
  }

  private writeJson(level: string, message: unknown, context?: string, trace?: string) {
    const requestId = getCurrentRequestId();
    const entry: Record<string, unknown> = {
      level,
      timestamp: new Date().toISOString(),
      ...(context ? { context } : {}),
      ...(requestId ? { requestId } : {}),
      message: message instanceof Error ? message.message : message,
      ...(trace ? { trace } : {}),
    };
    const stream = level === 'error' ? process.stderr : process.stdout;
    stream.write(`${JSON.stringify(entry)}\n`);
  }

  override log(message: unknown, context?: string) {
    if (this.useJson) {
      this.writeJson('info', message, context);
      return;
    }
    super.log(message, context);
  }

  override warn(message: unknown, context?: string) {
    if (this.useJson) {
      this.writeJson('warn', message, context);
      return;
    }
    super.warn(message, context);
  }

  override error(message: unknown, trace?: string, context?: string) {
    if (this.useJson) {
      this.writeJson('error', message, context, trace);
      return;
    }
    super.error(message, trace, context);
  }
}
