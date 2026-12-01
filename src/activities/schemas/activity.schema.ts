import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type ActivityDocument = HydratedDocument<Activity>;

export enum ActivityType {
  LEAD_CREATED = 'LEAD_CREATED',
  LEAD_UPDATED = 'LEAD_UPDATED',
  LEAD_DELETED = 'LEAD_DELETED',
  LEAD_CONVERTED = 'LEAD_CONVERTED',

  CUSTOMER_CREATED = 'CUSTOMER_CREATED',
  CUSTOMER_UPDATED = 'CUSTOMER_UPDATED',
  CUSTOMER_DELETED = 'CUSTOMER_DELETED',

  DEAL_CREATED = 'DEAL_CREATED',
  DEAL_UPDATED = 'DEAL_UPDATED',
  DEAL_WON = 'DEAL_WON',
  DEAL_LOST = 'DEAL_LOST',
  DEAL_DELETED = 'DEAL_DELETED',

  TASK_CREATED = 'TASK_CREATED',
  TASK_UPDATED = 'TASK_UPDATED',
  TASK_COMPLETED = 'TASK_COMPLETED',
  TASK_DELETED = 'TASK_DELETED',

  USER_CREATED = 'USER_CREATED',
  USER_UPDATED = 'USER_UPDATED',
  USER_DELETED = 'USER_DELETED',

  USER_LOGIN = 'USER_LOGIN',
  USER_LOGOUT = 'USER_LOGOUT',

  FOLLOW_UP_CREATED = 'FOLLOW_UP_CREATED',
  FOLLOW_UP_UPDATED = 'FOLLOW_UP_UPDATED',
  FOLLOW_UP_COMPLETED = 'FOLLOW_UP_COMPLETED',
  FOLLOW_UP_MISSED = 'FOLLOW_UP_MISSED',
  FOLLOW_UP_DELETED = 'FOLLOW_UP_DELETED',

  CONTACT_CREATED = 'CONTACT_CREATED',

  INVOICE_CREATED = 'INVOICE_CREATED',
  INVOICE_UPDATED = 'INVOICE_UPDATED',
  INVOICE_PAID = 'INVOICE_PAID',
  INVOICE_DELETED = 'INVOICE_DELETED',

  QUOTATION_CREATED = 'QUOTATION_CREATED',
  QUOTATION_UPDATED = 'QUOTATION_UPDATED',
  QUOTATION_DELETED = 'QUOTATION_DELETED',
  APPOINTMENT_CREATED = 'APPOINTMENT_CREATED',
  APPOINTMENT_UPDATED = 'APPOINTMENT_UPDATED',
  APPOINTMENT_CANCELLED = 'APPOINTMENT_CANCELLED',
  PROPERTY_CREATED = 'PROPERTY_CREATED',
  PROPERTY_UPDATED = 'PROPERTY_UPDATED',
  BUYER_REQUIREMENT_CREATED = 'BUYER_REQUIREMENT_CREATED',
  BUYER_REQUIREMENT_UPDATED = 'BUYER_REQUIREMENT_UPDATED',
  SITE_VISIT_CREATED = 'SITE_VISIT_CREATED',
  SITE_VISIT_UPDATED = 'SITE_VISIT_UPDATED',
}

@Schema({
  timestamps: true,
  collection: 'activities',
})
export class Activity {
  @Prop({ type: String, enum: ActivityType, required: true })
  type: ActivityType;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop()
  message?: string;

  // Flexible linking
  @Prop({ type: MongooseSchema.Types.ObjectId })
  entityId?: Types.ObjectId;

  @Prop()
  entityType?: string; // Lead, Deal, Task etc

  @Prop({ type: Object })
  metadata?: Record<string, any>;
}

export const ActivitySchema = SchemaFactory.createForClass(Activity);

ActivitySchema.index({ userId: 1 });
ActivitySchema.index({ entityId: 1 });
ActivitySchema.index({ entityType: 1 });
ActivitySchema.index({ type: 1 });
ActivitySchema.index({ createdAt: -1 });
