import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RATE_LIMIT_RULE, RateLimitRule } from './rate-limit.decorator';
import {
  AbuseProtectionService,
  rateLimitIp,
} from './abuse-protection.service';

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly abuse: AbuseProtectionService,
  ) {}
  async canActivate(context: ExecutionContext) {
    const rule = this.reflector.getAllAndOverride<RateLimitRule>(
      RATE_LIMIT_RULE,
      [context.getHandler(), context.getClass()],
    );
    if (!rule) return true;
    const request = context.switchToHttp().getRequest();
    const route = `${request.method}:${request.baseUrl || ''}${request.route?.path || '<unknown>'}`;
    await this.abuse.consume(
      `route:ip:${route}`,
      rateLimitIp(
        String(request.ip || request.socket?.remoteAddress || 'unknown'),
      ),
      rule.limit,
      rule.windowMs,
    );
    if (request.user?.accountId)
      await this.abuse.consume(
        `route:account:${route}`,
        String(request.user.accountId),
        rule.limit,
        rule.windowMs,
      );
    const email = request.body?.email;
    if (
      /\/auth\/(login|register|password-reset)$/.test(route) &&
      typeof email === 'string' &&
      email.trim()
    ) {
      await this.abuse.consume(
        `route:email:${route}`,
        email.trim().toLowerCase().slice(0, 254),
        Math.max(rule.limit * 5, 25),
        rule.windowMs,
      );
    }
    return true;
  }
}
