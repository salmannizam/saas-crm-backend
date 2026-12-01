import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'security_audit_events',
})
export class SecurityAuditEvent {
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  accountId?: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  tenantId?: Types.ObjectId;
  @Prop({ required: true }) requestId: string;
  @Prop({ required: true }) method: string;
  @Prop({ required: true, maxlength: 300 }) route: string;
  @Prop({ required: true }) statusCode: number;
  @Prop({ maxlength: 64 }) ipAddress?: string;
  @Prop({ maxlength: 512 }) userAgent?: string;
  @Prop({ type: Object }) resourceIds?: Record<string, string>;
  @Prop({ required: true }) expiresAt: Date;
}
export const SecurityAuditEventSchema =
  SchemaFactory.createForClass(SecurityAuditEvent);
SecurityAuditEventSchema.index({ createdAt: -1 });
SecurityAuditEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
