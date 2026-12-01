import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type QuotationDocument = HydratedDocument<Quotation>;

export enum QuotationStatus {
  DRAFT = 'DRAFT',
  SENT = 'SENT',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
}

@Schema({
  timestamps: true,
  collection: 'quotations',
})
export class Quotation {
  @Prop({ required: true })
  quotationNumber: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Customer',
    required: true,
  })
  customerId: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Deal' })
  dealId?: Types.ObjectId;

  @Prop({
    type: [
      {
        catalogItemId: {
          type: MongooseSchema.Types.ObjectId,
          ref: 'CatalogItem',
        },
        catalogUpdatedAt: Date,
        sku: String,
        unit: String,
        kind: String,
        name: { type: String, required: true },
        quantity: { type: Number, required: true, min: 1 },
        price: { type: Number, required: true, min: 0 },
        total: { type: Number, required: true, min: 0 },
      },
    ],
    default: [],
  })
  items: any[];

  @Prop({ default: 0 })
  subtotal: number;

  @Prop({ default: 0 })
  tax: number;

  @Prop({ default: 0 })
  discount: number;

  @Prop({ default: 0 })
  totalAmount: number;

  @Prop({ type: String, enum: QuotationStatus, default: QuotationStatus.DRAFT })
  status: QuotationStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy: Types.ObjectId;

  @Prop({ default: 'INR' })
  currency: string;

  @Prop()
  notes?: string;

  @Prop()
  validUntil?: Date;
}

export const QuotationSchema = SchemaFactory.createForClass(Quotation);

QuotationSchema.index({ tenantId: 1, quotationNumber: 1 }, { unique: true });
QuotationSchema.index({ customerId: 1 });
QuotationSchema.index({ dealId: 1 });
QuotationSchema.index({ createdBy: 1 });
QuotationSchema.index({ status: 1 });
QuotationSchema.index({ createdAt: -1 });
