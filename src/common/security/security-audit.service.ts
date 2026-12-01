import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SecurityAuditEvent } from './security-audit.schema';
import { securityLimit } from './abuse-protection.service';

@Injectable()
export class SecurityAuditService {
  private readonly logger = new Logger(SecurityAuditService.name);
  constructor(
    @InjectModel(SecurityAuditEvent.name)
    private readonly events: Model<SecurityAuditEvent>,
  ) {}
  async recordRequest(request: any, statusCode: number, requestId: string) {
    // Do not persist a row per rejected flood request; rate-limit buckets and HTTP logs retain those counts.
    if (
      statusCode === 429 ||
      !request.route ||
      ['GET', 'HEAD', 'OPTIONS'].includes(request.method)
    )
      return;
    const accountId = request.user?.accountId || request.securityAccountId;
    const tenantId = request.user?.tenantId;
    const resourceIds = Object.fromEntries(
      Object.entries(request.params || {}).filter(
        ([key, value]) =>
          /^(id|tenantId|accountId|subscriptionId|membershipId|attemptId)$/i.test(
            key,
          ) &&
          typeof value === 'string' &&
          /^[a-f0-9]{24}$/i.test(value),
      ),
    ) as Record<string, string>;
    try {
      await this.events.create({
        ...(Types.ObjectId.isValid(accountId || '') && { accountId }),
        ...(Types.ObjectId.isValid(tenantId || '') && { tenantId }),
        requestId,
        method: request.method,
        route: `${request.baseUrl || ''}${request.route.path}`.slice(0, 300),
        statusCode,
        ipAddress: String(
          request.ip || request.socket?.remoteAddress || '',
        ).slice(0, 64),
        userAgent: String(request.headers?.['user-agent'] || '').slice(0, 512),
        resourceIds,
        expiresAt: new Date(
          Date.now() +
            securityLimit('SECURITY_LOG_RETENTION_DAYS', 90) * 86400000,
        ),
      });
    } catch {
      this.logger.error(
        JSON.stringify({
          event: 'security_audit_write_failed',
          requestId,
          statusCode,
        }),
      );
    }
  }
  async list(page: number, limit: number) {
    const [items, total] = await Promise.all([
      this.events
        .find()
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.events.countDocuments(),
    ]);
    return { success: true, data: { items, total, page, limit } };
  }
}
