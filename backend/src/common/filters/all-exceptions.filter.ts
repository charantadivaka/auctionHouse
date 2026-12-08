import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw exception;
    }

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    let errorName: string | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
      } else if (typeof res === 'object' && res !== null) {
        const body = res as Record<string, any>;
        message = body.message ?? exception.message;
        if (typeof body.error === 'string') {
          errorName = body.error;
        }
      } else {
        message = exception.message;
      }
    } else {
      const pgCode = (exception as any)?.driverError?.code || (exception as any)?.code;
      const rawMessage = exception instanceof Error ? exception.message : '';

      if (pgCode === '23505') {
        status = HttpStatus.CONFLICT;
        message = 'Resource already exists';
        errorName = 'Conflict';
      } else if (pgCode === '23503') {
        status = HttpStatus.BAD_REQUEST;
        message = 'Invalid reference to related resource';
        errorName = 'Bad Request';
      } else if (pgCode === '22P02') {
        status = HttpStatus.BAD_REQUEST;
        message = 'Invalid input format';
        errorName = 'Bad Request';
      } else if (rawMessage.includes('not allowed by CORS')) {
        status = HttpStatus.FORBIDDEN;
        message = 'Origin not allowed by CORS';
        errorName = 'Forbidden';
      }
    }

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      const stack = exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(`${request.method} ${request.url} -> ${status}`, stack);
    }

    if (response.headersSent) {
      return;
    }

    const payload: Record<string, any> = {
      statusCode: status,
      message,
      timestamp: new Date().toISOString(),
      path: request.url,
    };
    if (errorName) {
      payload.error = errorName;
    }

    response.status(status).json(payload);
  }
}
