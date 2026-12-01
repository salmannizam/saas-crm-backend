import {
  PlatformStaff,
  PlatformStaffSchema,
} from '../platform/schemas/platform.schema';
import { CashfreePaymentProvider } from './cashfree-payment-provider';
import { PaymentGatewaysService } from './payment-gateways.service';
import {
  PaymentGatewaySettings,
  PaymentGatewaySettingsSchema,
  PaymentGatewayHealth,
  PaymentGatewayHealthSchema,
} from './schemas/payment-gateway.schema';
import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Membership,
  MembershipSchema,
} from '../memberships/schemas/membership.schema';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { Office, OfficeSchema } from '../offices/schemas/office.schema';
import { File, FileSchema } from '../files/schemas/file.schema';
import {
  BillingInvoice,
  BillingInvoiceSchema,
} from './schemas/billing-invoice.schema';
import {
  BillingPaymentAttempt,
  BillingPaymentAttemptSchema,
} from './schemas/payment-attempt.schema';
import {
  BillingWebhookEvent,
  BillingWebhookEventSchema,
} from './schemas/billing-webhook-event.schema';
import {
  TenantSubscription,
  TenantSubscriptionSchema,
} from './schemas/tenant-subscription.schema';
import { Lead, LeadSchema } from '../leads/schemas/lead.schema';
import {
  Invitation,
  InvitationSchema,
} from '../memberships/schemas/invitation.schema';
import {
  TenantUsageCounter,
  TenantUsageCounterSchema,
} from './schemas/tenant-usage-counter.schema';
import {
  TenantEvent,
  TenantEventSchema,
} from '../tenants/schemas/tenant-event.schema';
import { JobsModule } from '../jobs/jobs.module';
import { BillingRenewalProcessor } from './billing-renewal.processor';
import { BillingRenewalScheduler } from './billing-renewal.scheduler';
import { RazorpayPaymentProvider } from './razorpay-payment-provider';
import {
  BillingWebhookController,
  BillingReturnController,
  SubscriptionsController,
} from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
import {
  RequestRateLimit,
  RequestRateLimitSchema,
} from '../common/security/rate-limit.schema';

@Global()
@Module({
  imports: [
    JobsModule,
    MongooseModule.forFeature([
      { name: PlatformStaff.name, schema: PlatformStaffSchema },
      {
        name: PaymentGatewaySettings.name,
        schema: PaymentGatewaySettingsSchema,
      },
      { name: PaymentGatewayHealth.name, schema: PaymentGatewayHealthSchema },
      { name: Membership.name, schema: MembershipSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: Office.name, schema: OfficeSchema },
      { name: File.name, schema: FileSchema },
      { name: TenantSubscription.name, schema: TenantSubscriptionSchema },
      { name: BillingInvoice.name, schema: BillingInvoiceSchema },
      { name: BillingPaymentAttempt.name, schema: BillingPaymentAttemptSchema },
      { name: BillingWebhookEvent.name, schema: BillingWebhookEventSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Invitation.name, schema: InvitationSchema },
      { name: TenantUsageCounter.name, schema: TenantUsageCounterSchema },
      { name: TenantEvent.name, schema: TenantEventSchema },
      { name: RequestRateLimit.name, schema: RequestRateLimitSchema },
    ]),
  ],
  controllers: [
    SubscriptionsController,
    BillingWebhookController,
    BillingReturnController,
  ],
  providers: [
    PaymentGatewaysService,
    CashfreePaymentProvider,
    SubscriptionsService,
    RateLimitGuard,
    RazorpayPaymentProvider,
    BillingRenewalProcessor,
    BillingRenewalScheduler,
  ],
  exports: [PaymentGatewaysService, SubscriptionsService],
})
export class SubscriptionsModule {}
