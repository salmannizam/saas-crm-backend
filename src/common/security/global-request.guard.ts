import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import {
  AbuseProtectionService,
  securityLimit,
  rateLimitIp,
} from './abuse-protection.service';

@Injectable()
export class GlobalRequestGuard implements CanActivate {
  constructor(private readonly abuse: AbuseProtectionService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const ip = rateLimitIp(
      String(request.ip || request.socket?.remoteAddress || 'unknown'),
    );
    const route = `${request.baseUrl || ''}${request.route?.path || '<unknown>'}`;
    // Probes must remain callable when the rate-limit database they depend on is unavailable.
    if (
      (route.endsWith('/health/live') || route.endsWith('/health/ready')) &&
      ['GET', 'HEAD'].includes(request.method)
    )
      return true;
    await this.abuse.consume(
      'http:ip',
      ip,
      securityLimit('API_REQUESTS_PER_MINUTE', 600),
      60000,
    );
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      const webhook = route.includes('/webhooks/');
      await this.abuse.consume(
        webhook ? 'http:webhooks:ip' : 'http:writes:ip',
        ip,
        securityLimit(
          webhook ? 'WEBHOOK_REQUESTS_PER_MINUTE' : 'API_WRITES_PER_MINUTE',
          webhook ? 600 : 120,
        ),
        60000,
      );
    }
    if (/\/auth\//.test(route)) {
      const isLogin = route.endsWith('/login');
      const limit = securityLimit(
        isLogin ? 'LOGIN_PER_MINUTE' : 'AUTH_REQUESTS_PER_MINUTE',
        isLogin ? 5 : 10,
      );
      await this.abuse.consume(`auth:minute:${route}`, ip, limit, 60000);
      const email = request.body?.email;
      if (typeof email === 'string' && email.trim()) {
        await this.abuse.consume(
          `auth:identifier:${route}`,
          email.trim().toLowerCase().slice(0, 254),
          securityLimit('AUTH_IDENTIFIER_PER_MINUTE', 10),
          60000,
        );
      }
    }
    return true;
  }
}
