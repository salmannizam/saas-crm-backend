import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

@Schema({ timestamps: true, collection: 'platform_staff' })
export class PlatformStaff {
  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'Account',
    unique: true,
    index: true,
  })
  accountId: Types.ObjectId;
  @Prop({
    required: true,
    enum: ['platform_admin', 'support_agent', 'billing_admin'],
    index: true,
  })
  role: string;
  @Prop({ default: true, index: true }) active: boolean;
}
export const PlatformStaffSchema = SchemaFactory.createForClass(PlatformStaff);

@Schema({ timestamps: true, collection: 'platform_audit_logs' })
export class PlatformAuditLog {
  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'Account',
    index: true,
  })
  actorAccountId: Types.ObjectId;
  @Prop({ required: true, trim: true, index: true }) action: string;
  @Prop({ required: true, trim: true, index: true }) resourceType: string;
  @Prop({ required: true, trim: true, index: true }) resourceId: string;
  @Prop({ type: Object }) before?: Record<string, unknown>;
  @Prop({ type: Object }) after?: Record<string, unknown>;
  @Prop({ type: Object }) metadata?: Record<string, unknown>;
  @Prop({ trim: true }) ip?: string;
  @Prop({ trim: true }) userAgent?: string;
}
export const PlatformAuditLogSchema =
  SchemaFactory.createForClass(PlatformAuditLog);

@Schema({ timestamps: true, collection: 'platform_support_sessions' })
export class PlatformSupportSession {
  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'Account',
    index: true,
  })
  actorAccountId: Types.ObjectId;
  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'Tenant',
    index: true,
  })
  tenantId: Types.ObjectId;
  @Prop({ required: true, trim: true, maxlength: 500 }) reason: string;
  @Prop({
    required: true,
    default: 'read_only',
    enum: ['read_only', 'tenant_admin_emulation'],
  })
  scope: string;
  @Prop({ required: true, index: true }) expiresAt: Date;
  @Prop({ default: null }) endedAt?: Date | null;
}
export const PlatformSupportSessionSchema = SchemaFactory.createForClass(
  PlatformSupportSession,
);
