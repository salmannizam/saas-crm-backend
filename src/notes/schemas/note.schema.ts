import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type NoteDocument = HydratedDocument<Note>;

@Schema({
  timestamps: true,
  collection: 'notes',
})
export class Note {
  @Prop({
    required: true,
    trim: true,
  })
  content: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
  })
  createdBy: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    required: true,
  })
  entityId: Types.ObjectId;

  @Prop({
    required: true,
    trim: true,
    uppercase: true,
  })
  entityType: string; // LEAD CUSTOMER DEAL TASK CONTACT
}

export const NoteSchema = SchemaFactory.createForClass(Note);

NoteSchema.index({
  entityType: 1,
  entityId: 1,
});

NoteSchema.index({
  createdBy: 1,
});
