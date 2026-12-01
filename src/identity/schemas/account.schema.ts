import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AccountDocument = HydratedDocument<Account>;

@Schema({ timestamps: true, collection: 'accounts' })
export class Account {
  /** Stable, product-independent identity. Mongo ObjectIds are serialized as strings. */
  @Prop({ required: true, lowercase: true, trim: true, unique: true })
  email: string;

  @Prop({ required: true, select: false })
  passwordHash: string;

  @Prop({ enum: ['active', 'suspended'], default: 'active', index: true })
  status: 'active' | 'suspended';

  @Prop({ default: null })
  lastLoginAt?: Date | null;

  @Prop({ default: false })
  emailVerified: boolean;

  @Prop({ default: null })
  passwordResetTokenHash?: string | null;

  @Prop({ default: null })
  passwordResetExpiresAt?: Date | null;

  @Prop({ default: null, select: false })
  emailVerificationTokenHash?: string | null;

  @Prop({ default: null })
  emailVerificationExpiresAt?: Date | null;

  @Prop({ default: null })
  pendingEmail?: string | null;

  @Prop({ default: null, select: false })
  emailChangeTokenHash?: string | null;

  @Prop({ default: null })
  emailChangeExpiresAt?: Date | null;
}

export const AccountSchema = SchemaFactory.createForClass(Account);
