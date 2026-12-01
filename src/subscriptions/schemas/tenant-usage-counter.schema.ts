import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, Schema as MongooseSchema } from 'mongoose';

@Schema({ timestamps: true, collection: 'tenant_usage_counters' })
export class TenantUsageCounter {
  @Prop({ required: true, type: MongooseSchema.Types.ObjectId, ref: 'Tenant' })
  tenantId: Types.ObjectId;
  @Prop({ required: true, uppercase: true, trim: true }) productCode: string;
  @Prop({ required: true, trim: true }) key: string;
  @Prop({ required: true }) periodStart: Date;
  @Prop({ required: true, min: 0, default: 0 }) value: number;
}
export const TenantUsageCounterSchema =
  SchemaFactory.createForClass(TenantUsageCounter);
TenantUsageCounterSchema.index(
  { tenantId: 1, productCode: 1, key: 1, periodStart: 1 },
  { unique: true },
);
