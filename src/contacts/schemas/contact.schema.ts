import { communicationPreferenceSchema } from '../../common/communication-preferences';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type ContactDocument = HydratedDocument<Contact>;

@Schema({
  timestamps: true,
  collection: 'contacts',
})
export class Contact {
  @Prop({ type: communicationPreferenceSchema, default: () => ({}) })
  communicationPreferences?: any;

  @Prop({ required: true, trim: true })
  firstName: string;

  @Prop({ trim: true })
  lastName?: string;

  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop()
  phone?: string;

  @Prop()
  designation?: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    required: true,
  })
  customerId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId; // NEW

  @Prop({ default: true })
  isPrimary: boolean;

  @Prop({ type: Object, default: {} })
  customFields: Record<string, unknown>;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Contact' })
  mergedIntoContactId?: Types.ObjectId;

  @Prop({ default: 0 })
  mergeRevision: number;

  @Prop({ default: true })
  isActive: boolean;
}

export const ContactSchema = SchemaFactory.createForClass(Contact);

ContactSchema.index({ customerId: 1, email: 1 }, { unique: true });

ContactSchema.index({ customerId: 1 });
ContactSchema.index({ email: 1 });
ContactSchema.index({ createdBy: 1 }); // NEW
