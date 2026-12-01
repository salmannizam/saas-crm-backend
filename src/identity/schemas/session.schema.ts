import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type SessionDocument = HydratedDocument<Session>;

@Schema({ timestamps: true, collection: 'account_sessions' })
export class Session {
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  accountId: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  tenantId: Types.ObjectId;
  @Prop({ required: true, default: 'crm' }) product: string;
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  membershipId: Types.ObjectId;
  @Prop({ required: true, unique: true, select: false })
  refreshTokenHash: string;
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ default: null }) revokedAt?: Date | null;
  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  replacedBySessionId?: Types.ObjectId | null;
  @Prop() userAgent?: string;
}

export const SessionSchema = SchemaFactory.createForClass(Session);
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
SessionSchema.index({ accountId: 1, revokedAt: 1, expiresAt: 1 });
