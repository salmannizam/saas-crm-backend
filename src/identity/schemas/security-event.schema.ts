import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, Schema as MongooseSchema } from 'mongoose';

@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'account_security_events',
})
export class AccountSecurityEvent {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Account',
    default: null,
    index: true,
  })
  accountId?: Types.ObjectId | null;
  @Prop({ required: true, trim: true, index: true }) action: string;
  @Prop({ required: true, enum: ['success', 'failure', 'requested'] }) outcome:
    | 'success'
    | 'failure'
    | 'requested';
  @Prop({ trim: true }) identifierHash?: string;
  @Prop({ trim: true }) ipHash?: string;
  @Prop({ maxlength: 64 }) ipAddress?: string;
  @Prop() expiresAt?: Date;
  @Prop({ trim: true, maxlength: 512 }) userAgent?: string;
  @Prop({ type: Object }) details?: Record<string, unknown>;
}
export const AccountSecurityEventSchema =
  SchemaFactory.createForClass(AccountSecurityEvent);
AccountSecurityEventSchema.index({ accountId: 1, createdAt: -1 });

AccountSecurityEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
