import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ timestamps: true, collection: 'request_rate_limits' })
export class RequestRateLimit {
  @Prop({ required: true, unique: true }) bucketKey: string;
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ required: true, min: 1 }) hits: number;
}
export const RequestRateLimitSchema =
  SchemaFactory.createForClass(RequestRateLimit);
RequestRateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
