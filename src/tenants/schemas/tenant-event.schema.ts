import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type TenantEventDocument = HydratedDocument<TenantEvent>;

@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'tenant_events',
})
export class TenantEvent {
  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'Tenant',
    index: true,
  })
  tenantId: Types.ObjectId;

  @Prop({
    required: true,
    type: MongooseSchema.Types.ObjectId,
    ref: 'Account',
    index: true,
  })
  accountId: Types.ObjectId;

  @Prop({
    required: true,
    enum: [
      'created',
      'updated',
      'suspended',
      'reactivated',
      'archived',
      'deleted',
      'member_invited',
      'member_joined',
      'member_suspended',
      'member_reactivated',
      'member_revoked',
      'member_left',
      'invitation_declined',
      'invitation_revoked',
      'role_created',
      'role_updated',
      'role_deleted',
      'billing_subscription_started',
      'billing_plan_change_scheduled',
      'billing_subscription_cancelled',
      'billing_subscription_reactivated',
      'billing_contact_updated',
      'billing_refund_requested',
    ],
  })
  action: string;

  @Prop({ type: Object })
  details?: Record<string, unknown>;
}

export const TenantEventSchema = SchemaFactory.createForClass(TenantEvent);
TenantEventSchema.index({ tenantId: 1, createdAt: -1 });
