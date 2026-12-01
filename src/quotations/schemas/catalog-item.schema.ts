import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
export type CatalogItemDocument = HydratedDocument<CatalogItem>;
@Schema({ timestamps: true, collection: 'catalog_items' })
export class CatalogItem {
  @Prop({ required: true, uppercase: true, trim: true, maxlength: 60 })
  sku: string;
  @Prop({ required: true, trim: true, maxlength: 200 }) name: string;
  @Prop({ enum: ['product', 'service'], required: true }) kind: string;
  @Prop({ trim: true, maxlength: 80 }) category?: string;
  @Prop({ required: true, trim: true, maxlength: 40 }) unit: string;
  @Prop({ required: true, uppercase: true }) currency: string;
  @Prop({ required: true, min: 0 }) price: number;
  @Prop({ default: true }) isActive: boolean;
}
export const CatalogItemSchema = SchemaFactory.createForClass(CatalogItem);
CatalogItemSchema.index({ tenantId: 1, sku: 1 }, { unique: true });
CatalogItemSchema.index({ tenantId: 1, isActive: 1, name: 1 });
