import {
  SecurityAuditEvent,
  SecurityAuditEventSchema,
} from './security-audit.schema';
import { SecurityAuditService } from './security-audit.service';
import { APP_GUARD } from '@nestjs/core';
import { GlobalRequestGuard } from './global-request.guard';
import { AbuseProtectionService } from './abuse-protection.service';
import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RequestRateLimit, RequestRateLimitSchema } from './rate-limit.schema';
import { RateLimitGuard } from './rate-limit.guard';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SecurityAuditEvent.name, schema: SecurityAuditEventSchema },
      { name: RequestRateLimit.name, schema: RequestRateLimitSchema },
    ]),
  ],
  providers: [
    SecurityAuditService,
    AbuseProtectionService,
    RateLimitGuard,
    { provide: APP_GUARD, useClass: GlobalRequestGuard },
  ],
  exports: [
    SecurityAuditService,
    AbuseProtectionService,
    RateLimitGuard,
    MongooseModule,
  ],
})
export class SecurityModule {}
