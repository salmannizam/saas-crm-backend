import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ _id: false })
export class SubscriptionPlanTerms {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Plan', required: true })
  planId: Types.ObjectId;
  @Prop({ required: true }) planCode: string;
  @Prop({ required: true }) planName: string;
  @Prop({ required: true }) planVersion: number;
  @Prop({ required: true }) billingInterval: string;
  @Prop({ required: true }) currency: string;
  @Prop({ required: true }) priceMinorUnits: number;
  @Prop({ default: 0, min: 0 }) taxRateBps: number;
  @Prop() taxRateCode?: string;
  @Prop() taxJurisdiction?: string;
  @Prop({ trim: true }) providerPlanId?: string;
  @Prop({ type: [String], default: undefined })
  eligibleBusinessTypes?: string[];
  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  entitlements: any[];
}
const SubscriptionPlanTermsSchema = SchemaFactory.createForClass(
  SubscriptionPlanTerms,
);

@Schema({ _id: false })
export class BillingContact {
  @Prop({ required: true, trim: true, maxlength: 120 }) name: string;
  @Prop({ required: true, lowercase: true, trim: true, maxlength: 254 })
  email: string;
  @Prop({ trim: true, maxlength: 32 }) phone?: string;
  @Prop({ type: MongooseSchema.Types.Mixed, default: {} }) address: Record<
    string,
    string
  >;
  @Prop({ trim: true, maxlength: 64 }) taxId?: string;
}
const BillingContactSchema = SchemaFactory.createForClass(BillingContact);

@Schema({ timestamps: true, collection: 'tenant_subscriptions' })
export class TenantSubscription {
  @Prop({ default: false }) planChangePending: boolean;
  @Prop({ default: 0 }) lastProviderEventAt: number;
  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'Tenant',
    index: true,
  })
  tenantId: Types.ObjectId;
  @Prop({ required: true, uppercase: true, trim: true }) productCode: string;
  @Prop({ default: true, index: true }) isCurrent: boolean;
  @Prop({ type: SubscriptionPlanTermsSchema, required: true })
  currentPlan: SubscriptionPlanTerms;
  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] }) planHistory: Array<
    Record<string, unknown>
  >;
  @Prop({
    enum: [
      'incomplete',
      'trial',
      'active',
      'past_due',
      'grace_period',
      'cancelled',
      'suspended',
      'expired',
    ],
    default: 'incomplete',
    index: true,
  })
  status:
    | 'incomplete'
    | 'trial'
    | 'active'
    | 'past_due'
    | 'grace_period'
    | 'cancelled'
    | 'suspended'
    | 'expired';
  @Prop({ type: BillingContactSchema, required: true })
  billingContact: BillingContact;
  @Prop({ type: Date, default: null }) trialEndsAt?: Date | null;
  @Prop({ type: Date, default: null }) currentPeriodStartsAt?: Date | null;
  @Prop({ type: Date, default: null }) currentPeriodEndsAt?: Date | null;
  @Prop({ default: false }) cancelAtPeriodEnd: boolean;
  @Prop({ type: Date, default: null }) cancelledAt?: Date | null;
  @Prop({ type: Date, default: null }) gracePeriodEndsAt?: Date | null;
  @Prop({ type: SubscriptionPlanTermsSchema, default: null })
  scheduledPlan?: SubscriptionPlanTerms | null;
  @Prop({ type: Date, default: null }) scheduledPlanEffectiveAt?: Date | null;
  @Prop({ trim: true }) providerCode?: string;
  @Prop({ trim: true }) providerCustomerId?: string;
  @Prop({ trim: true }) providerSubscriptionId?: string;
  @Prop({ trim: true }) providerPlanId?: string;
}
export const TenantSubscriptionSchema =
  SchemaFactory.createForClass(TenantSubscription);
TenantSubscriptionSchema.index({ tenantId: 1, productCode: 1, createdAt: -1 });
TenantSubscriptionSchema.index({ tenantId: 1, productCode: 1, status: 1 });
TenantSubscriptionSchema.index(
  { tenantId: 1, productCode: 1, isCurrent: 1 },
  { unique: true, partialFilterExpression: { isCurrent: true } },
);
