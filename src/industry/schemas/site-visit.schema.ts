import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type SiteVisitDocument = HydratedDocument<SiteVisit>;

@Schema({ timestamps: true, collection: 'property_site_visits' })
export class SiteVisit {
  // Ownership is added and enforced by the connection's tenant isolation plugin.
  declare tenantId: Types.ObjectId;
  declare officeId?: Types.ObjectId;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Property',
    required: true,
  })
  propertyId: Types.ObjectId;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    required: true,
  })
  customerId: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  agentId: Types.ObjectId;
  @Prop({ required: true }) startsAt: Date;
  @Prop({ required: true }) endsAt: Date;
  @Prop({
    required: true,
    enum: ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'],
    default: 'SCHEDULED',
  })
  status: string;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;
}

export const SiteVisitSchema = SchemaFactory.createForClass(SiteVisit);
SiteVisitSchema.index({ agentId: 1, startsAt: 1, endsAt: 1, status: 1 });
SiteVisitSchema.index({ propertyId: 1, startsAt: 1, status: 1 });
