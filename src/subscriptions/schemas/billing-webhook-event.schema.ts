import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';

@Schema({ timestamps: true, collection: 'billing_webhook_events' })
export class BillingWebhookEvent {
  @Prop({ required: true, trim: true }) providerCode: string;
  @Prop({ required: true, trim: true }) eventId: string;
  @Prop({ required: true, trim: true }) eventType: string;
  @Prop({
    enum: ['processing', 'processed', 'failed'],
    default: 'processing',
    index: true,
  })
  status: 'processing' | 'processed' | 'failed';
  @Prop({ type: MongooseSchema.Types.Mixed }) normalizedEvent?: Record<
    string,
    unknown
  >;
  @Prop({ trim: true }) failureCode?: string;
  @Prop({ type: Date, default: null }) processedAt?: Date | null;
  @Prop({ type: Date, default: null, index: true })
  processingStartedAt?: Date | null;
}
export const BillingWebhookEventSchema =
  SchemaFactory.createForClass(BillingWebhookEvent);
BillingWebhookEventSchema.index(
  { providerCode: 1, eventId: 1 },
  { unique: true },
);
