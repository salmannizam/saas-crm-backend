import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type TenantDocument = HydratedDocument<Tenant>;
export type TenantStatus = 'active' | 'suspended' | 'archived' | 'deleted';

@Schema({ timestamps: true, collection: 'tenants' })
export class Tenant {
  @Prop({ default: 0 }) resourceRevision: number;
  @Prop({ required: true, trim: true, maxlength: 120 })
  name: string;

  @Prop({ required: true, lowercase: true, trim: true })
  slug: string;

  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'Account',
    index: true,
  })
  ownerAccountId: Types.ObjectId;

  @Prop({
    enum: ['active', 'suspended', 'archived', 'deleted'],
    default: 'active',
    index: true,
  })
  status: TenantStatus;

  @Prop({ trim: true, maxlength: 80 })
  region?: string;

  @Prop({ type: Object, default: { timezone: 'UTC', currency: 'USD' } })
  settings: {
    timezone: string;
    currency: string;
    customization?: any;
    [key: string]: unknown;
  };

  @Prop({ type: Date, default: null })
  deletedAt?: Date | null;
}

export const TenantSchema = SchemaFactory.createForClass(Tenant);
TenantSchema.index({ slug: 1 }, { unique: true });
TenantSchema.index({ ownerAccountId: 1, status: 1 });
