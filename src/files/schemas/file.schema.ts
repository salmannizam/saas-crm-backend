import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type FileDocument = HydratedDocument<File>;

@Schema({
  timestamps: true,
  collection: 'files',
})
export class File {
  // Persisted by the tenant isolation schema plugin.
  officeId?: Types.ObjectId;
  @Prop({ required: true, trim: true })
  originalName: string;

  @Prop({ required: true, trim: true })
  fileName: string;

  @Prop({ required: true })
  mimeType: string;

  @Prop({ required: true })
  fileSize: number;

  @Prop({ required: true })
  fileUrl: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  uploadedBy: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId })
  entityId?: Types.ObjectId;

  @Prop({ required: true, trim: true, uppercase: true })
  entityType: string;

  @Prop({ required: true })
  storageKey: string;

  @Prop({ default: false })
  isPublic: boolean;
}

export const FileSchema = SchemaFactory.createForClass(File);

FileSchema.index({ entityType: 1, entityId: 1 });
FileSchema.index({ uploadedBy: 1 });
FileSchema.index({ storageKey: 1 });
FileSchema.index({ createdAt: -1 });
