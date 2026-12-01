import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, Schema as MongooseSchema } from 'mongoose';

@Schema({ timestamps: true, collection: 'offices' })
export class Office {
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ required: true, trim: true, uppercase: true }) code: string;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Office', default: null })
  parentOfficeId?: Types.ObjectId | null;
  @Prop({ type: Object, default: {} }) address: {
    line1?: string;
    line2?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
  };
  @Prop({ enum: ['active', 'inactive'], default: 'active', index: true })
  status: 'active' | 'inactive';
}

export const OfficeSchema = SchemaFactory.createForClass(Office);
OfficeSchema.index({ tenantId: 1, code: 1 }, { unique: true });
OfficeSchema.index({ tenantId: 1, parentOfficeId: 1 });
