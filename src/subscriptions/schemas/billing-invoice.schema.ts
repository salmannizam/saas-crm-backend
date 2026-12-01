import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ timestamps: true, collection: 'billing_invoices' })
export class BillingInvoice {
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
  @Prop({ required: true, trim: true }) invoiceNumber: string;
  @Prop({
    enum: ['draft', 'open', 'paid', 'void', 'uncollectible'],
    default: 'open',
    index: true,
  })
  status: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';
  @Prop({ required: true, uppercase: true }) currency: string;
  @Prop({ required: true, min: 0 }) subtotalMinorUnits: number;
  @Prop({ required: true, min: 0, default: 0 }) taxMinorUnits: number;
  @Prop({ required: true, min: 0 }) totalMinorUnits: number;
  @Prop({ required: true, min: 0, default: 0 }) paidMinorUnits: number;
  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  billingContactSnapshot: Record<string, unknown>;
  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] }) lineItems: Array<
    Record<string, unknown>
  >;
  @Prop({ trim: true }) taxRateCode?: string;
  @Prop({ trim: true }) taxJurisdiction?: string;
  @Prop({ type: Date, required: true }) issuedAt: Date;
  @Prop({ type: Date, required: true }) dueAt: Date;
  @Prop({ type: Date, default: null }) paidAt?: Date | null;
  @Prop({ trim: true }) providerInvoiceId?: string;
  @Prop({ trim: true }) providerCode?: string;
  @Prop({ type: Date, required: true }) billingPeriodStartsAt: Date;
  @Prop({ type: Date, required: true }) billingPeriodEndsAt: Date;
}
export const BillingInvoiceSchema =
  SchemaFactory.createForClass(BillingInvoice);
BillingInvoiceSchema.index({ tenantId: 1, subscriptionId: 1, createdAt: -1 });
BillingInvoiceSchema.index({ tenantId: 1, invoiceNumber: 1 }, { unique: true });
BillingInvoiceSchema.index(
  { subscriptionId: 1, billingPeriodStartsAt: 1 },
  { unique: true },
);
