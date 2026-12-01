import { SecurityAuditService } from '../security/security-audit.service';
import { INestApplication, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';

/** Express middleware logs all responses, including failures raised by guards. */
export function installRequestLogger(app: INestApplication) {
  const logger = new Logger('HttpRequest');
  const audit = app.get(SecurityAuditService);
  app.use((request: any, response: any, next: () => void) => {
    const requestId = randomUUID();
    const startedAt = Date.now();
    request.requestId = requestId;
    response.setHeader('X-Request-Id', requestId);
    response.on('finish', () => {
      const path = request.route?.path
        ? `${request.baseUrl || ''}${request.route.path}`
        : '<unmatched-route>';
      const errorCode = response.getHeader('X-Error-Code');
      logger.log(
        JSON.stringify({
          event: 'http_request',
          requestId,
          method: request.method,
          ipAddress: String(
            request.ip || request.socket?.remoteAddress || '',
          ).slice(0, 64),
          path,
          statusCode: response.statusCode,
          ...(typeof errorCode === 'string' && { errorCode }),
          durationMs: Date.now() - startedAt,
          ...(request.user?.tenantId && {
            tenantId: String(request.user.tenantId),
          }),
          ...(request.user?.accountId && {
            accountId: String(request.user.accountId),
          }),
        }),
      );
      void audit.recordRequest(request, response.statusCode, requestId);
    });
    next();
  });
}
