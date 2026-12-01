import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type TaskDocument = HydratedDocument<Task>;

export enum TaskType {
  CALL = 'CALL',
  EMAIL = 'EMAIL',
  MEETING = 'MEETING',
  FOLLOW_UP = 'FOLLOW_UP',
  OTHER = 'OTHER',
}

export enum TaskStatus {
  OPEN = 'OPEN',
  IN_PROGRESS = 'IN_PROGRESS',
  DONE = 'DONE',
  CANCELLED = 'CANCELLED',
}

export enum TaskPriority {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
}

@Schema({
  timestamps: true,
  collection: 'tasks',
})
export class Task {
  @Prop({ required: true, trim: true })
  title: string;

  @Prop()
  description?: string;

  @Prop({ type: String, enum: TaskStatus, default: TaskStatus.OPEN })
  status: TaskStatus;

  @Prop({ type: String, enum: TaskPriority, default: TaskPriority.MEDIUM })
  priority: TaskPriority;

  @Prop({
    type: String,
    enum: TaskType,
    default: TaskType.OTHER,
  })
  type: TaskType;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  assignedTo: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;

  @Prop({ type: Date })
  dueDate?: Date;

  // Link to CRM entities
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Lead' })
  leadId?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Customer' })
  customerId?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Deal' })
  dealId?: Types.ObjectId;

  @Prop({
    type: [String],
    default: [],
  })
  comments: string[];

  @Prop()
  completedAt?: Date;

  @Prop()
  reminderAt?: Date;

  @Prop() reminderSentAt?: Date;
  @Prop() reminderRetryAt?: Date;
  @Prop() reminderLastError?: string;
  @Prop({ default: 0 }) reminderAttempts: number;
}

export const TaskSchema = SchemaFactory.createForClass(Task);

TaskSchema.index({ assignedTo: 1 });
TaskSchema.index({ createdBy: 1 });
TaskSchema.index({ status: 1 });
TaskSchema.index({ priority: 1 });
TaskSchema.index({ dueDate: 1 });
TaskSchema.index({ tenantId: 1, reminderSentAt: 1, status: 1, reminderAt: 1 });
