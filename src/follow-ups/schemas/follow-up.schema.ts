import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type FollowUpDocument = HydratedDocument<FollowUp>;

export enum FollowUpStatus {
  PENDING = 'PENDING',
  COMPLETED = 'COMPLETED',
  MISSED = 'MISSED',
}

@Schema({
  timestamps: true,
  collection: 'follow_ups',
})
export class FollowUp {
  @Prop({ required: true, trim: true })
  title: string;

  @Prop()
  notes?: string;

  @Prop({ required: true })
  followUpDate: Date;

  @Prop({ type: String, enum: FollowUpStatus, default: FollowUpStatus.PENDING })
  status: FollowUpStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  assignedTo: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId; // NEW

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  entityId: Types.ObjectId;

  @Prop({ required: true, trim: true, uppercase: true })
  entityType: string; // LEAD, CUSTOMER, DEAL, TASK, CONTACT
}

export const FollowUpSchema = SchemaFactory.createForClass(FollowUp);

FollowUpSchema.index({ assignedTo: 1 });
FollowUpSchema.index({ createdBy: 1 }); // NEW
FollowUpSchema.index({ followUpDate: 1 });
FollowUpSchema.index({ status: 1 });
FollowUpSchema.index({ entityType: 1, entityId: 1 });
