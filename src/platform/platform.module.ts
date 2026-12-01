import {
  AccountSecurityEvent,
  AccountSecurityEventSchema,
} from '../identity/schemas/security-event.schema';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { IdentityModule } from '../identity/identity.module';
import { CatalogModule } from '../catalog/catalog.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { Plan, PlanSchema } from '../catalog/schemas/plan.schema';
import { Product, ProductSchema } from '../catalog/schemas/product.schema';
import {
  TenantSubscription,
  TenantSubscriptionSchema,
} from '../subscriptions/schemas/tenant-subscription.schema';
import {
  Membership,
  MembershipSchema,
} from '../memberships/schemas/membership.schema';
import { Account, AccountSchema } from '../identity/schemas/account.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { TenantsModule } from '../tenants/tenants.module';
import { MembershipsModule } from '../memberships/memberships.module';
import {
  PlatformAuditLog,
  PlatformAuditLogSchema,
  PlatformStaff,
  PlatformStaffSchema,
  PlatformSupportSession,
  PlatformSupportSessionSchema,
} from './schemas/platform.schema';
import { PlatformController } from './platform.controller';
import {
  PlatformGuard,
  PlatformAdminGuard,
  PlatformBillingGuard,
} from './platform.guard';
import { PlatformAdminSeed } from './platform-admin.seed';
import { getJwtAccessSecret } from '../auth/jwt-secret';

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: getJwtAccessSecret(config),
      }),
    }),
    IdentityModule,
    TenantsModule,
    MembershipsModule,
    CatalogModule,
    SubscriptionsModule,
    MongooseModule.forFeature([
      { name: AccountSecurityEvent.name, schema: AccountSecurityEventSchema },
      { name: PlatformStaff.name, schema: PlatformStaffSchema },
      { name: PlatformAuditLog.name, schema: PlatformAuditLogSchema },
      {
        name: PlatformSupportSession.name,
        schema: PlatformSupportSessionSchema,
      },
      { name: Account.name, schema: AccountSchema },
      { name: User.name, schema: UserSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: Plan.name, schema: PlanSchema },
      { name: Product.name, schema: ProductSchema },
      { name: TenantSubscription.name, schema: TenantSubscriptionSchema },
      { name: Membership.name, schema: MembershipSchema },
    ]),
  ],
  controllers: [PlatformController],
  providers: [
    PlatformGuard,
    PlatformAdminGuard,
    PlatformBillingGuard,
    PlatformAdminSeed,
  ],
})
export class PlatformModule {}
