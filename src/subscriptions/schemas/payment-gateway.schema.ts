import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ timestamps: true, collection: 'payment_gateway_settings' })
export class PaymentGatewaySettings {
  @Prop({ required: true, unique: true, default: 'billing' }) key: string;
  @Prop({ enum: ['razorpay', 'cashfree'], default: 'razorpay' })
  primary: string;
  @Prop({ enum: ['razorpay', 'cashfree', 'none'], default: 'none' })
  fallback: string;
  @Prop({ default: 3, min: 2, max: 20 }) failureThreshold: number;
  @Prop({ default: 300, min: 60, max: 3600 }) cooldownSeconds: number;
}
export const PaymentGatewaySettingsSchema = SchemaFactory.createForClass(
  PaymentGatewaySettings,
);

@Schema({ timestamps: true, collection: 'payment_gateway_health' })
export class PaymentGatewayHealth {
  @Prop({ required: true, unique: true, enum: ['razorpay', 'cashfree'] })
  code: string;
  @Prop({ default: 0 }) failures: number;
  @Prop({ type: Date, default: null }) windowStartedAt: Date | null;
  @Prop({ type: Date, default: null }) blockedUntil: Date | null;
  @Prop({ type: Date, default: null }) lastFailureAt: Date | null;
}
export const PaymentGatewayHealthSchema =
  SchemaFactory.createForClass(PaymentGatewayHealth);
