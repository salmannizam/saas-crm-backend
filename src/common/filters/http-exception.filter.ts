import { ProviderRequestError } from '../../subscriptions/payment-provider';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';

const STATUS_CODES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHENTICATED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'VALIDATION_ERROR',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'INTERNAL_SERVER_ERROR',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const exceptionBody =
      exception instanceof HttpException ? exception.getResponse() : undefined;
    const body =
      typeof exceptionBody === 'object' && exceptionBody !== null
        ? (exceptionBody as Record<string, any>)
        : {};
    const messages = Array.isArray(body.message) ? body.message : undefined;
    const isInternal =
      status >= HttpStatus.INTERNAL_SERVER_ERROR &&
      !(exception instanceof ProviderRequestError);
    const code = isInternal
      ? 'INTERNAL_SERVER_ERROR'
      : typeof body.code === 'string'
        ? body.code
        : messages
          ? 'VALIDATION_ERROR'
          : STATUS_CODES[status] || 'REQUEST_FAILED';
    const message = isInternal
      ? 'An unexpected error occurred'
      : typeof body.message === 'string'
        ? body.message
        : messages
          ? 'Request validation failed'
          : typeof exceptionBody === 'string'
            ? exceptionBody
            : 'Request failed';
    const details: Record<string, unknown> = {};
    if (!isInternal) {
      if (messages) details.errors = messages;
      for (const [key, value] of Object.entries(body)) {
        if (!['code', 'message', 'statusCode', 'error'].includes(key))
          details[key] = value;
      }
    }
    const path = request.route?.path
      ? `${request.baseUrl || ''}${request.route.path}`
      : '<unmatched-route>';
    response.setHeader('X-Error-Code', code);
    if (status === 429 && Number.isFinite(body.retryAfter))
      response.setHeader('Retry-After', String(body.retryAfter));

    if (isInternal) {
      const errorName =
        exception instanceof Error ? exception.name : 'UnknownException';
      console.error('Unhandled API exception', {
        method: request.method,
        path,
        errorName,
      });
    }

    response.status(status).json({
      success: false,
      code,
      statusCode: status,
      message,
      ...(Object.keys(details).length ? { details } : {}),
      timestamp: new Date().toISOString(),
      path,
    });
  }
}
