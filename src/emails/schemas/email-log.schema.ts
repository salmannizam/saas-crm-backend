import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type EmailLogDocument = HydratedDocument<EmailLog>;

export enum EmailStatus {
  PENDING = 'PENDING',
  SENT = 'SENT',
  FAILED = 'FAILED',
  SUPPRESSED = 'SUPPRESSED',
}

@Schema({
  timestamps: true,
  collection: 'email_logs',
})
export class EmailLog {
  @Prop({ enum: ['TRANSACTIONAL', 'PROMOTIONAL'] }) purpose?: string;

  @Prop({
    required: true,
  })
  to: string;

  @Prop()
  subject?: string;

  @Prop()
  templateCode?: string;

  @Prop({
    type: String,
    enum: EmailStatus,
    default: EmailStatus.PENDING,
  })
  status: EmailStatus;

  @Prop()
  error?: string;

  @Prop({
    type: Object,
    default: {},
  })
  payload?: Record<string, any>;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
  })
  createdBy?: Types.ObjectId;
}

export const EmailLogSchema = SchemaFactory.createForClass(EmailLog);

EmailLogSchema.index({
  status: 1,
});

EmailLogSchema.index({
  createdAt: -1,
});
