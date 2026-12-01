import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type ClinicAvailabilityDocument = HydratedDocument<ClinicAvailability>;

@Schema({ timestamps: true, collection: 'clinic_availability' })
export class ClinicAvailability {
  // Ownership is added and enforced by the connection's tenant isolation plugin.
  declare tenantId: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  practitionerId: Types.ObjectId;
  @Prop({ required: true, min: 0, max: 6 }) dayOfWeek: number;
  @Prop({ required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ })
  startTime: string;
  @Prop({ required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ }) endTime: string;
  @Prop({ required: true, default: 'UTC' }) timeZone: string;
  @Prop({ default: true }) isActive: boolean;
}

export const ClinicAvailabilitySchema =
  SchemaFactory.createForClass(ClinicAvailability);
ClinicAvailabilitySchema.index(
  { practitionerId: 1, dayOfWeek: 1 },
  { unique: true },
);
