import { isIP } from 'net';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHmac } from 'crypto';
import { Model } from 'mongoose';
import { RequestRateLimit } from './rate-limit.schema';

export function securityLimit(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > 1000000)
    throw new Error(
      `${name} must be a positive integer no larger than 1000000`,
    );
  return number;
}

export function rateLimitIp(value: string): string {
  const ip = value.toLowerCase().replace(/^::ffff:/, '');
  if (isIP(ip) !== 6) return ip;
  const [left, right] = ip.split('::');
  const a = left ? left.split(':') : [];
  const b = right ? right.split(':') : [];
  const expanded =
    right !== undefined
      ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b]
      : a;
  return (
    expanded
      .slice(0, 4)
      .map((part) => parseInt(part || '0', 16).toString(16))
      .join(':') + '::/64'
  );
}

@Injectable()
export class AbuseProtectionService {
  constructor(
    @InjectModel(RequestRateLimit.name)
    private readonly limits: Model<RequestRateLimit>,
  ) {}

  async consume(
    scope: string,
    subject: string,
    limit: number,
    windowMs: number,
  ) {
    const secret =
      process.env.RATE_LIMIT_HASH_SECRET || process.env.JWT_ACCESS_SECRET;
    if (!secret) throw new Error('A rate limit hashing secret is required');
    const now = Date.now();
    const end = (Math.floor(now / windowMs) + 1) * windowMs;
    const bucketKey = createHmac('sha256', secret)
      .update(`${scope}:${subject}:${windowMs}:${end}`)
      .digest('hex');
    let record: any;
    try {
      record = await this.limits
        .findOneAndUpdate(
          { bucketKey },
          {
            $inc: { hits: 1 },
            $setOnInsert: { bucketKey, expiresAt: new Date(end + windowMs) },
          },
          { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
        )
        .lean()
        .exec();
    } catch (error) {
      if ((error as any)?.code !== 11000) throw error;
      record = await this.limits
        .findOneAndUpdate(
          { bucketKey },
          { $inc: { hits: 1 } },
          { returnDocument: 'after' },
        )
        .lean()
        .exec();
    }
    if (!record || record.hits > limit) {
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Try again later.',
          retryAfter: Math.max(1, Math.ceil((end - now) / 1000)),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async securityEmail(recipient: string) {
    const to = recipient.trim().toLowerCase();
    await this.consume(
      'security-email:recipient:minute',
      to,
      securityLimit('AUTH_EMAIL_RECIPIENT_PER_MINUTE', 1),
      60000,
    );
    await this.consume(
      'security-email:recipient:hour',
      to,
      securityLimit('AUTH_EMAIL_RECIPIENT_PER_HOUR', 5),
      3600000,
    );
    await this.consume(
      'security-email:global',
      'platform',
      securityLimit('AUTH_EMAIL_PER_MINUTE', 60),
      60000,
    );
  }

  async crmEmail(recipient: string, tenantId: string, actorId?: string) {
    const to = recipient.trim().toLowerCase();
    await this.consume(
      'crm-email:recipient:minute',
      to,
      securityLimit('EMAIL_RECIPIENT_PER_MINUTE', 3),
      60000,
    );
    await this.consume(
      'crm-email:recipient:hour',
      to,
      securityLimit('EMAIL_RECIPIENT_PER_HOUR', 20),
      3600000,
    );
    if (actorId)
      await this.consume(
        'crm-email:actor',
        actorId,
        securityLimit('EMAIL_ACTOR_PER_MINUTE', 10),
        60000,
      );
    await this.consume(
      'crm-email:tenant:minute',
      tenantId,
      securityLimit('EMAIL_TENANT_PER_MINUTE', 30),
      60000,
    );
    await this.consume(
      'crm-email:tenant:day',
      tenantId,
      securityLimit('EMAIL_TENANT_PER_DAY', 1000),
      86400000,
    );
  }

  async emailDelivery(tenantId: string) {
    // Retry attempts count too, so a broken SMTP server cannot cause unbounded sends.
    await this.consume(
      'email-delivery:tenant',
      tenantId,
      securityLimit('EMAIL_TENANT_PER_MINUTE', 30),
      60000,
    );
    await this.consume(
      'email-delivery:platform',
      'platform',
      securityLimit('EMAIL_DELIVERY_PER_MINUTE', 300),
      60000,
    );
  }
}
