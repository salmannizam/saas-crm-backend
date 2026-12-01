import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type InvitationDocument = HydratedDocument<Invitation>;
export type InvitationStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'revoked'
  | 'expired';

@Schema({ timestamps: true, collection: 'tenant_invitations' })
export class Invitation {
  @Prop({ required: true, type: MongooseSchema.Types.ObjectId, ref: 'Tenant' })
  tenantId: Types.ObjectId;

  @Prop({ required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true, select: false })
  tokenHash: string;

  @Prop({
    enum: ['pending', 'accepted', 'declined', 'revoked', 'expired'],
    default: 'pending',
    index: true,
  })
  status: InvitationStatus;

  @Prop({ required: true, type: MongooseSchema.Types.ObjectId, ref: 'Account' })
  invitedByAccountId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Account', default: null })
  acceptedByAccountId?: Types.ObjectId | null;

  @Prop({ required: true })
  expiresAt: Date;

  @Prop({ type: Date, default: Date.now })
  lastSentAt: Date;
}

export const InvitationSchema = SchemaFactory.createForClass(Invitation);
InvitationSchema.index(
  { tenantId: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
InvitationSchema.index({ tokenHash: 1 }, { unique: true });
InvitationSchema.index({ tenantId: 1, createdAt: -1 });
