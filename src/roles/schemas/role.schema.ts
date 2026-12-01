import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type RoleDocument = HydratedDocument<Role>;

@Schema({
  timestamps: true,
  collection: 'roles',
})
export class Role {
  @Prop({ required: true, trim: true })
  name: string;

  @Prop()
  color?: string;

  @Prop({ default: 0 })
  sortOrder: number;

  @Prop({ required: true, trim: true, uppercase: true })
  code: string;

  @Prop()
  description?: string;

  @Prop({ required: true, min: 0 })
  level: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Role', default: null })
  reportsToRoleId?: Types.ObjectId;

  @Prop({ type: [String], default: [] })
  permissions: string[];

  @Prop({ default: false })
  canViewHierarchy: boolean; // NEW: if true, sees subordinate data

  @Prop({ enum: ['all', 'assigned'], default: 'assigned' })
  officeScope: 'all' | 'assigned';

  @Prop({ default: false })
  isSystemRole: boolean;

  @Prop({ default: true })
  isActive: boolean;
}

export const RoleSchema = SchemaFactory.createForClass(Role);

RoleSchema.index({ tenantId: 1, code: 1 }, { unique: true });
RoleSchema.index({ level: 1 });
RoleSchema.index({ isActive: 1 });
RoleSchema.index({ canViewHierarchy: 1 });
