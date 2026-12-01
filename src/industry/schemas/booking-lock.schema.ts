import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type BookingLockDocument = HydratedDocument<BookingLock>;

// Stable resource rows provide a shared write conflict across API processes.
// These are transaction fences, not expiring leases or timed reservations.
@Schema({ collection: 'booking_locks' })
export class BookingLock {
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  tenantId: Types.ObjectId;

  @Prop({ required: true })
  resource: string;

  @Prop({ default: 0 })
  revision: number;
}

export const BookingLockSchema = SchemaFactory.createForClass(BookingLock);
BookingLockSchema.index({ tenantId: 1, resource: 1 }, { unique: true });
