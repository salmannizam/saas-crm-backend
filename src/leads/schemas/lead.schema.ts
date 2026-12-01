import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type LeadDocument = HydratedDocument<Lead>;

export enum LeadStatus {
  NEW = 'NEW',
  CONTACTED = 'CONTACTED',
  QUALIFIED = 'QUALIFIED',
  PROPOSAL = 'PROPOSAL',
  WON = 'WON',
  LOST = 'LOST',
}

@Schema({
  timestamps: true,
  collection: 'leads',
})
export class Lead {
  @Prop({ type: MongooseSchema.Types.ObjectId }) integrationId?: Types.ObjectId;
  @Prop({ maxlength: 128 }) externalEventId?: string;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ lowercase: true, trim: true })
  email?: string;

  @Prop()
  phone?: string;

  @Prop()
  company?: string;

  @Prop({ type: String, default: LeadStatus.NEW })
  status: LeadStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  assignedTo: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;

  @Prop()
  source?: string; // website, referral, ads, etc.

  @Prop()
  notes?: string;

  @Prop({ type: Object, default: {} })
  customFields: Record<string, unknown>;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Lead' })
  mergedIntoLeadId?: Types.ObjectId;

  @Prop({ default: 0 })
  mergeRevision: number;

  @Prop({ default: true })
  isActive: boolean;
}

export const LeadSchema = SchemaFactory.createForClass(Lead);
LeadSchema.index(
  { integrationId: 1, externalEventId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      integrationId: { $exists: true },
      externalEventId: { $exists: true },
    },
  },
);
