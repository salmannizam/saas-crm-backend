import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_RULE = 'rateLimitRule';
export interface RateLimitRule {
  limit: number;
  windowMs: number;
}
export const RateLimit = (limit: number, windowMs: number) =>
  SetMetadata(RATE_LIMIT_RULE, { limit, windowMs } satisfies RateLimitRule);
