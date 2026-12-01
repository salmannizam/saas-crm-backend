import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type ClinicAppointmentDocument = HydratedDocument<ClinicAppointment>;
export type ClinicAppointmentStatus =
  | 'BOOKED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

@Schema({ timestamps: true, collection: 'clinic_appointments' })
export class ClinicAppointment {
  // Ownership is added and enforced by the connection's tenant isolation plugin.
  declare tenantId: Types.ObjectId;
  declare officeId?: Types.ObjectId;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    required: true,
  })
  patientId: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  practitionerId: Types.ObjectId;
  @Prop({ required: true }) startsAt: Date;
  @Prop({ required: true }) endsAt: Date;
  @Prop({ required: true, default: 'UTC' }) timeZone: string;
  @Prop({
    required: true,
    enum: ['BOOKED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'],
    default: 'BOOKED',
  })
  status: ClinicAppointmentStatus;
  @Prop() followUpAt?: Date;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Task' })
  followUpTaskId?: Types.ObjectId;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;
}

export const ClinicAppointmentSchema =
  SchemaFactory.createForClass(ClinicAppointment);
ClinicAppointmentSchema.index({
  practitionerId: 1,
  startsAt: 1,
  endsAt: 1,
  status: 1,
});
ClinicAppointmentSchema.index({ patientId: 1, startsAt: -1 });
