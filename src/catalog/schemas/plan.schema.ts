import { PLAN_BUSINESS_TYPES, PlanBusinessType } from '../catalog.constants';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';
import { Types } from 'mongoose';

@Schema({ _id: false })
export class PlanEntitlement {
  @Prop({ required: true }) key: string;
  @Prop({ required: true }) type: 'feature' | 'limit' | 'usage';
  @Prop({ required: true, type: MongooseSchema.Types.Mixed }) value: unknown;
}
const PlanEntitlementSchema = SchemaFactory.createForClass(PlanEntitlement);

@Schema({ _id: false })
export class TrialPolicy {
  @Prop({ default: false }) enabled: boolean;
  @Prop({ min: 0, default: 0 }) days: number;
}
const TrialPolicySchema = SchemaFactory.createForClass(TrialPolicy);

@Schema({ timestamps: true, collection: 'plans' })
export class Plan {
  // Missing legacy eligibility is intentionally not interpreted as all industries.
  @Prop({ type: [String], enum: PLAN_BUSINESS_TYPES, default: undefined })
  eligibleBusinessTypes?: PlanBusinessType[];
  @Prop({ required: true, uppercase: true, trim: true }) productCode: string;
  @Prop({ required: true, trim: true }) code: string;
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ required: true, min: 1 }) version: number;
  @Prop({ enum: ['monthly', 'yearly', 'one_time'], required: true })
  billingInterval: 'monthly' | 'yearly' | 'one_time';
  @Prop({ required: true, uppercase: true, minlength: 3, maxlength: 3 })
  currency: string;
  @Prop({ required: true, min: 0 }) priceMinorUnits: number;
  @Prop({
    type: TrialPolicySchema,
    default: () => ({ enabled: false, days: 0 }),
  })
  trialPolicy: TrialPolicy;
  @Prop({ type: [PlanEntitlementSchema], default: [] })
  entitlements: PlanEntitlement[];
  @Prop({
    enum: ['draft', 'published', 'retired'],
    default: 'draft',
    index: true,
  })
  status: 'draft' | 'published' | 'retired';
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Plan', default: null })
  supersedesPlanId?: Types.ObjectId | null;
  @Prop({ default: 0 }) sortOrder: number;
  @Prop({ trim: true }) razorpayPlanId?: string;
  @Prop() razorpayPriceMinorUnits?: number;
}
export const PlanSchema = SchemaFactory.createForClass(Plan);
PlanSchema.index({ productCode: 1, code: 1, version: 1 }, { unique: true });
PlanSchema.index({ productCode: 1, status: 1, sortOrder: 1 });
