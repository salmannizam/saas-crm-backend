import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { UsersModule } from '../users/users.module';
import { RolesModule } from '../roles/roles.module';
import { IdentityModule } from '../identity/identity.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { TenantsModule } from '../tenants/tenants.module';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
import {
  RequestRateLimit,
  RequestRateLimitSchema,
} from '../common/security/rate-limit.schema';
import { getJwtAccessSecret } from './jwt-secret';
import {
  PlatformStaff,
  PlatformStaffSchema,
  PlatformAuditLog,
  PlatformAuditLogSchema,
  PlatformSupportSession,
  PlatformSupportSessionSchema,
} from '../platform/schemas/platform.schema';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';

@Module({
  imports: [
    UsersModule,
    IdentityModule,
    MembershipsModule,
    TenantsModule,
    RolesModule,
    MongooseModule.forFeature([
      { name: RequestRateLimit.name, schema: RequestRateLimitSchema },
      { name: PlatformStaff.name, schema: PlatformStaffSchema },
      { name: PlatformAuditLog.name, schema: PlatformAuditLogSchema },
      {
        name: PlatformSupportSession.name,
        schema: PlatformSupportSessionSchema,
      },
      { name: Tenant.name, schema: TenantSchema },
    ]),
    PassportModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        secret: getJwtAccessSecret(configService),
        signOptions: {
          expiresIn:
            configService.get<number>('JWT_ACCESS_EXPIRES_IN') || '15m',
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, RateLimitGuard],
})
export class AuthModule {}
