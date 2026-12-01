import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type DealDocument = HydratedDocument<Deal>;

export enum DealStage {
  NEW = 'NEW',
  QUALIFICATION = 'QUALIFICATION',
  PROPOSAL = 'PROPOSAL',
  NEGOTIATION = 'NEGOTIATION',
  WON = 'WON',
  LOST = 'LOST',
}

@Schema({
  timestamps: true,
  collection: 'deals',
})
export class Deal {
  @Prop({ required: true, trim: true })
  title: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    required: true,
  })
  customerId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  ownerId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId; // NEW

  @Prop({ type: String, default: DealStage.NEW })
  stage: string;

  @Prop({ default: 0 })
  value: number;

  @Prop({ default: 0 })
  probability: number;

  @Prop({ type: Object, default: {} })
  customFields: Record<string, unknown>;

  @Prop()
  description?: string;

  @Prop()
  lostReason?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Lead' })
  sourceLeadId?: Types.ObjectId;

  @Prop({ required: true })
  dealNumber: string;

  @Prop({ default: 'INR' })
  currency: string;

  @Prop()
  expectedCloseDate?: Date;
}

export const DealSchema = SchemaFactory.createForClass(Deal);

DealSchema.index({ customerId: 1 });
DealSchema.index({ ownerId: 1 });
DealSchema.index({ createdBy: 1 }); // NEW
DealSchema.index({ stage: 1 });
DealSchema.index({ expectedCloseDate: 1 });
DealSchema.index({ tenantId: 1, dealNumber: 1 }, { unique: true });
