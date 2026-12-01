import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type CommentDocument = HydratedDocument<Comment>;

@Schema({
  timestamps: true,
  collection: 'comments',
})
export class Comment {
  @Prop({ required: true, trim: true })
  content: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  entityId: Types.ObjectId;

  @Prop({ required: true, trim: true, uppercase: true })
  entityType: string; // LEAD, CUSTOMER, DEAL, TASK, CONTACT, FOLLOWUP

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Comment', default: null })
  parentId?: Types.ObjectId; // For threaded replies
}

export const CommentSchema = SchemaFactory.createForClass(Comment);

CommentSchema.index({ entityType: 1, entityId: 1 });
CommentSchema.index({ createdBy: 1 });
CommentSchema.index({ parentId: 1 });
CommentSchema.index({ createdAt: -1 });
