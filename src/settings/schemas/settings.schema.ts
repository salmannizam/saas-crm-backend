import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type SettingsDocument = HydratedDocument<Settings>;

@Schema({
  timestamps: true,
  collection: 'settings',
})
export class Settings {
  @Prop({ default: 'My CRM' })
  companyName: string;

  @Prop()
  logo?: string;

  @Prop({ default: 'MM/DD/YYYY' })
  dateFormat: string;

  @Prop({ default: 'system' })
  theme: string;

  @Prop({ default: 'UTC' })
  timezone?: string;

  @Prop({
    type: Object,
    default: {},
  })
  modules: Record<string, boolean>;

  @Prop({
    type: Object,
    default: {},
  })
  preferences: Record<string, any>;

  @Prop({
    type: Object,
    default: {},
  })
  smtp: {
    host?: string;
    port?: number;
    secure?: boolean;
    username?: string;
    password?: string;
    fromEmail?: string;
    fromName?: string;
  };

  @Prop({
    type: Object,
    default: {},
  })
  storage: {
    provider?: string;
    bucket?: string;
    publicBucket?: string;
  };

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User' })
  updatedBy?: Types.ObjectId; // Track who last updated
}

export const SettingsSchema = SchemaFactory.createForClass(Settings);
