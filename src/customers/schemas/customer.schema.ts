import { communicationPreferenceSchema } from '../../common/communication-preferences';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type CustomerDocument = HydratedDocument<Customer>;

@Schema({
  timestamps: true,
  collection: 'customers',
})
export class Customer {
  @Prop({ type: communicationPreferenceSchema, default: () => ({}) })
  communicationPreferences?: any;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ lowercase: true, trim: true })
  email?: string;

  @Prop()
  phone?: string;

  @Prop()
  company?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  ownerId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Lead', required: false })
  sourceLeadId?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Customer' })
  mergedIntoCustomerId?: Types.ObjectId;

  @Prop({ default: 0 })
  mergeRevision: number;

  @Prop()
  address?: string;

  @Prop()
  city?: string;

  @Prop()
  state?: string;

  @Prop()
  country?: string;

  @Prop({ maxlength: 100 })
  industry?: string;

  @Prop()
  website?: string;

  @Prop()
  designation?: string;

  @Prop({
    type: Object,
    default: {},
  })
  customFields: Record<string, any>;

  @Prop({
    default: true,
  })
  isActive: boolean;
}

export const CustomerSchema = SchemaFactory.createForClass(Customer);

CustomerSchema.index({ email: 1 });
CustomerSchema.index({ phone: 1 });
CustomerSchema.index({ ownerId: 1 });
CustomerSchema.index(
  { tenantId: 1, sourceLeadId: 1 },
  {
    unique: true,
    partialFilterExpression: { sourceLeadId: { $exists: true } },
  },
);
