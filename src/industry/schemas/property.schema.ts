import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type PropertyDocument = HydratedDocument<Property>;
export type PropertyStatus =
  | 'AVAILABLE'
  | 'UNDER_OFFER'
  | 'SOLD'
  | 'RENTED'
  | 'WITHDRAWN';

@Schema({ timestamps: true, collection: 'properties' })
export class Property {
  // Ownership is added and enforced by the connection's tenant isolation plugin.
  declare tenantId: Types.ObjectId;
  declare officeId?: Types.ObjectId;
  @Prop({ required: true, trim: true, maxlength: 160 }) title: string;
  @Prop({ required: true, enum: ['SALE', 'RENT'] }) listingType:
    | 'SALE'
    | 'RENT';
  @Prop({ required: true, min: 0 }) price: number;
  @Prop({ required: true, trim: true, maxlength: 120 }) propertyType: string;
  @Prop({ required: true, trim: true, maxlength: 200 }) address: string;
  @Prop({ required: true, trim: true, maxlength: 100 }) city: string;
  @Prop({ min: 0 }) bedrooms?: number;
  @Prop({ min: 0 }) bathrooms?: number;
  @Prop({ min: 0 }) area?: number;
  @Prop({ trim: true, uppercase: true, minlength: 3, maxlength: 3 })
  currency: string;
  @Prop({
    required: true,
    enum: ['AVAILABLE', 'UNDER_OFFER', 'SOLD', 'RENTED', 'WITHDRAWN'],
    default: 'AVAILABLE',
  })
  status: PropertyStatus;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  ownerId: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;
}

export const PropertySchema = SchemaFactory.createForClass(Property);
PropertySchema.index({ status: 1, city: 1, price: 1 });
PropertySchema.index({ ownerId: 1, createdAt: -1 });
