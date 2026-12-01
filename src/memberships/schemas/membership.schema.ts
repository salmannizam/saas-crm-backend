import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type MembershipDocument = HydratedDocument<Membership>;
export type MembershipStatus =
  | 'invited'
  | 'active'
  | 'suspended'
  | 'revoked'
  | 'left';

@Schema({ timestamps: true, collection: 'tenant_memberships' })
export class Membership {
  @Prop({ required: true, type: MongooseSchema.Types.ObjectId, ref: 'Tenant' })
  tenantId: Types.ObjectId;

  @Prop({ required: true, type: MongooseSchema.Types.ObjectId, ref: 'Account' })
  accountId: Types.ObjectId;

  @Prop({
    enum: ['invited', 'active', 'suspended', 'revoked', 'left'],
    default: 'active',
    index: true,
  })
  status: MembershipStatus;

  @Prop({ default: false })
  isOwner: boolean;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Account' })
  addedByAccountId?: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Role', default: null })
  roleId?: Types.ObjectId | null;

  @Prop({ type: [MongooseSchema.Types.ObjectId], ref: 'Office', default: [] })
  officeIds: Types.ObjectId[];

  @Prop({ default: true })
  allOffices: boolean;

  @Prop({ type: Date, default: null })
  joinedAt?: Date | null;
}

export const MembershipSchema = SchemaFactory.createForClass(Membership);
MembershipSchema.index({ tenantId: 1, accountId: 1 }, { unique: true });
MembershipSchema.index({ tenantId: 1, status: 1 });
