import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, Schema as MongooseSchema } from 'mongoose';

@Schema({ timestamps: true, collection: 'billing_payment_attempts' })
export class BillingPaymentAttempt {
  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'Tenant',
    index: true,
  })
  tenantId: Types.ObjectId;
  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'TenantSubscription',
    index: true,
  })
  subscriptionId: Types.ObjectId;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'BillingInvoice',
    default: null,
  })
  invoiceId?: Types.ObjectId | null;
  @Prop({ enum: ['payment', 'refund', 'credit'], default: 'payment' }) kind:
    | 'payment'
    | 'refund'
    | 'credit';
  @Prop({
    enum: [
      'pending',
      'requires_action',
      'succeeded',
      'failed',
      'cancelled',
      'partially_refunded',
      'refunded',
    ],
    default: 'pending',
    index: true,
  })
  status:
    | 'pending'
    | 'requires_action'
    | 'succeeded'
    | 'failed'
    | 'cancelled'
    | 'partially_refunded'
    | 'refunded';
  @Prop({ required: true, min: 0 }) amountMinorUnits: number;
  @Prop({ required: true, uppercase: true }) currency: string;
  @Prop({ required: true }) providerCode: string;
  @Prop({ trim: true }) providerReference?: string;
  @Prop({ type: MongooseSchema.Types.Mixed, select: false })
  checkoutData?: Record<string, unknown>;
  @Prop({ trim: true }) providerPaymentId?: string;
  @Prop({ trim: true }) providerCustomerId?: string;
  @Prop({ trim: true }) providerSubscriptionId?: string;
  @Prop({ trim: true }) providerInvoiceId?: string;
  @Prop({ trim: true }) failureCode?: string;
  @Prop({ trim: true }) failureMessage?: string;
  @Prop({ type: Date, default: null }) settledAt?: Date | null;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'BillingPaymentAttempt',
    default: null,
  })
  relatedAttemptId?: Types.ObjectId | null;
  @Prop({ trim: true }) idempotencyKey?: string;
}
export const BillingPaymentAttemptSchema = SchemaFactory.createForClass(
  BillingPaymentAttempt,
);
BillingPaymentAttemptSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $exists: true } },
  },
);
BillingPaymentAttemptSchema.index({
  tenantId: 1,
  subscriptionId: 1,
  createdAt: -1,
});
