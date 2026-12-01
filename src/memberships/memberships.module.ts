import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { EmailsModule } from '../emails/emails.module';
import { IdentityModule } from '../identity/identity.module';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import {
  TenantEvent,
  TenantEventSchema,
} from '../tenants/schemas/tenant-event.schema';
import {
  InvitationsController,
  TenantMembershipsController,
} from './memberships.controller';
import { MembershipsService } from './memberships.service';
import { Invitation, InvitationSchema } from './schemas/invitation.schema';
import { Membership, MembershipSchema } from './schemas/membership.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Role, RoleSchema } from '../roles/schemas/role.schema';
import { OfficesModule } from '../offices/offices.module';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
import {
  RequestRateLimit,
  RequestRateLimitSchema,
} from '../common/security/rate-limit.schema';

@Module({
  imports: [
    IdentityModule,
    EmailsModule,
    OfficesModule,
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: TenantEvent.name, schema: TenantEventSchema },
      { name: Membership.name, schema: MembershipSchema },
      { name: Invitation.name, schema: InvitationSchema },
      { name: User.name, schema: UserSchema },
      { name: Role.name, schema: RoleSchema },
      { name: RequestRateLimit.name, schema: RequestRateLimitSchema },
    ]),
  ],
  controllers: [TenantMembershipsController, InvitationsController],
  providers: [MembershipsService, RateLimitGuard],
  exports: [MembershipsService],
})
export class MembershipsModule {}
