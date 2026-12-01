import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type SavedFilterDocument = HydratedDocument<SavedFilter>;

@Schema({
  timestamps: true,
  collection: 'saved_filters',
})
export class SavedFilter {
  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, trim: true, uppercase: true })
  module: string;

  @Prop({ type: Object, default: {} })
  filters: Record<string, any>;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;

  @Prop({ default: false })
  isPublic: boolean;

  @Prop({ default: 0 })
  sortOrder: number;

  @Prop({ default: false })
  isDefault: boolean;
}

export const SavedFilterSchema = SchemaFactory.createForClass(SavedFilter);

SavedFilterSchema.index({ module: 1 });
SavedFilterSchema.index({ createdBy: 1 });
SavedFilterSchema.index({ isPublic: 1 });
SavedFilterSchema.index({ sortOrder: 1 });
SavedFilterSchema.index({ module: 1, createdBy: 1 });
