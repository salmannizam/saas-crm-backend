import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type BuyerRequirementDocument = HydratedDocument<BuyerRequirement>;

@Schema({ timestamps: true, collection: 'buyer_requirements' })
export class BuyerRequirement {
  // Ownership is added and enforced by the connection's tenant isolation plugin.
  declare tenantId: Types.ObjectId;
  declare officeId?: Types.ObjectId;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    required: true,
  })
  customerId: Types.ObjectId;
  @Prop({ required: true, enum: ['SALE', 'RENT'] }) listingType:
    | 'SALE'
    | 'RENT';
  @Prop({ required: true, trim: true, maxlength: 100 }) city: string;
  @Prop({ required: true, min: 0 }) minPrice: number;
  @Prop({ required: true, min: 0 }) maxPrice: number;
  @Prop({
    required: true,
    trim: true,
    uppercase: true,
    minlength: 3,
    maxlength: 3,
  })
  currency: string;
  @Prop({ min: 0 }) bedrooms?: number;
  @Prop({ trim: true, maxlength: 120 }) propertyType?: string;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  ownerId: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;
}

export const BuyerRequirementSchema =
  SchemaFactory.createForClass(BuyerRequirement);
BuyerRequirementSchema.index({ customerId: 1, createdAt: -1 });
BuyerRequirementSchema.index({
  listingType: 1,
  city: 1,
  minPrice: 1,
  maxPrice: 1,
});
