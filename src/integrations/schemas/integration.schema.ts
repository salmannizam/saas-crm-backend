import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type IntegrationDocument = HydratedDocument<Integration>;

export enum IntegrationProvider {
  FACEBOOK = 'FACEBOOK',
  INSTAGRAM = 'INSTAGRAM',
  GOOGLE = 'GOOGLE',
  LINKEDIN = 'LINKEDIN',
  WEBHOOK = 'WEBHOOK',
}

export enum LeadAssignmentMode {
  FIXED_USER = 'FIXED_USER', // All leads to one user
  ROUND_ROBIN = 'ROUND_ROBIN', // Distribute equally
  ROLE_BASED = 'ROLE_BASED', // Random user from role
}

@Schema({
  timestamps: true,
  collection: 'integrations',
})
export class Integration {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Office', required: true })
  officeId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, enum: IntegrationProvider })
  provider: IntegrationProvider;

  @Prop({ default: true })
  isActive: boolean;

  // Credentials for API/webhook
  @Prop({ type: Object, default: {}, select: false })
  credentials: Record<string, any>;

  // Lead assignment settings
  @Prop({
    type: String,
    enum: LeadAssignmentMode,
    default: LeadAssignmentMode.FIXED_USER,
  })
  assignmentMode: LeadAssignmentMode;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  assignedUserId?: Types.ObjectId; // For FIXED_USER mode

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Role', default: null })
  assignedRoleId?: Types.ObjectId; // For ROUND_ROBIN / ROLE_BASED

  @Prop({ default: 0 })
  lastAssignedIndex: number; // For round-robin tracking

  @Prop({ type: Object, default: {} })
  settings: Record<string, any>;

  @Prop()
  lastSyncAt?: Date;

  @Prop({ default: 0 })
  totalLeadsReceived: number;

  @Prop({ default: 0 })
  totalLeadsCreated: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  createdBy?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  updatedBy?: Types.ObjectId;

  @Prop({ default: 0 })
  totalLeadsAssigned: number;

  @Prop({ type: Object })
  rawData?: Record<string, any>;
}

export const IntegrationSchema = SchemaFactory.createForClass(Integration);

IntegrationSchema.index({ provider: 1 });
IntegrationSchema.index({ isActive: 1 });
IntegrationSchema.index({ assignedUserId: 1 });
IntegrationSchema.index({ assignedRoleId: 1 });
