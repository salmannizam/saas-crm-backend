import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

import { HydratedDocument } from 'mongoose';

export type EmailTemplateDocument = HydratedDocument<EmailTemplate>;

export enum EmailType {
  TRANSACTIONAL = 'TRANSACTIONAL',
  PROMOTIONAL = 'PROMOTIONAL',
}

@Schema({
  timestamps: true,
  collection: 'email_templates',
})
export class EmailTemplate {
  @Prop({
    required: true,
    unique: true,
    uppercase: true,
  })
  code: string;

  @Prop({
    required: true,
  })
  name: string;

  @Prop({
    type: String,
    enum: EmailType,
    default: EmailType.TRANSACTIONAL,
  })
  type: EmailType;

  @Prop({
    required: true,
  })
  subject: string;

  @Prop({
    required: true,
  })
  body: string;

  @Prop({
    default: true,
  })
  isActive: boolean;
}

export const EmailTemplateSchema = SchemaFactory.createForClass(EmailTemplate);

EmailTemplateSchema.index({
  code: 1,
});
