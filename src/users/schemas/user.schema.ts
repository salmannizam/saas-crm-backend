import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type UserDocument = HydratedDocument<User>;

@Schema({
  timestamps: true,
  collection: 'users',
})
export class User {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Role',
    default: null,
  })
  roleId: Types.ObjectId;

  /** Stable identity link; migrate all legacy profiles before enabling this release. */
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Account',
    required: true,
    index: true,
  })
  accountId?: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    default: null,
  })
  reportingToUserId?: Types.ObjectId;

  @Prop({
    required: true,
    trim: true,
  })
  firstName: string;

  @Prop({
    trim: true,
  })
  lastName?: string;

  @Prop({
    unique: true,
    sparse: true,
  })
  phone?: string;

  @Prop({
    default: true,
  })
  isActive: boolean;

  @Prop({
    default: false,
  })
  isSuperAdmin: boolean; // Hidden from normal users
}

export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.virtual('email').get(function (this: any) {
  return this.accountId && typeof this.accountId === 'object'
    ? this.accountId.email
    : undefined;
});
UserSchema.set('toJSON', { virtuals: true });
UserSchema.pre(/^find/, function () {
  (this as any).populate({ path: 'accountId', select: 'email status' });
});
UserSchema.post(/^find/, function (result: any) {
  const profiles = Array.isArray(result) ? result : result ? [result] : [];
  for (const profile of profiles) {
    if (
      profile &&
      !profile.$__ &&
      profile.accountId &&
      typeof profile.accountId === 'object'
    )
      profile.email = profile.accountId.email;
  }
});

UserSchema.index({ accountId: 1 }, { unique: true, sparse: true });
UserSchema.index({ roleId: 1 });
UserSchema.index({ reportingToUserId: 1 });
UserSchema.index({ isActive: 1 });
UserSchema.index({ isSuperAdmin: 1 });
