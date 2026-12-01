import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ timestamps: true, collection: 'products' })
export class Product {
  @Prop({ required: true, uppercase: true, trim: true }) code: string;
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ required: true, trim: true }) description: string;
  @Prop({
    enum: ['available', 'coming_soon', 'disabled'],
    default: 'coming_soon',
  })
  status: 'available' | 'coming_soon' | 'disabled';
  @Prop({ default: 0 }) sortOrder: number;
}
export const ProductSchema = SchemaFactory.createForClass(Product);
ProductSchema.index({ code: 1 }, { unique: true });
