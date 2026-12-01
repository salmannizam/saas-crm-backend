import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type TagDocument = HydratedDocument<Tag>;

@Schema({
  timestamps: true,
  collection: 'tags',
})
export class Tag {
  @Prop({ required: true, trim: true, unique: true })
  name: string;

  @Prop({ default: '#6B7280' }) // Default gray color
  color?: string;

  @Prop({ type: [String], default: [] })
  modules: string[];

  @Prop({ default: true })
  isActive: boolean;

  @Prop({ default: Date.now })
  createdAt: Date;

  @Prop({ default: Date.now })
  updatedAt: Date;

  @Prop({ default: '' })
  createdBy: string;

  @Prop({ default: '' })
  updatedBy: string;
}

export const TagSchema = SchemaFactory.createForClass(Tag);

TagSchema.index({ name: 1 }, { unique: true });
TagSchema.index({ modules: 1 });
TagSchema.index({ isActive: 1 });
