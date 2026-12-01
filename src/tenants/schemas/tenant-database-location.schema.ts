import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, Schema as MongooseSchema } from 'mongoose';

/** Control-plane routing metadata. Never store credentials or connection URIs here. */
@Schema({ timestamps: true, collection: 'tenant_database_locations' })
export class TenantDatabaseLocation {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Tenant',
    required: true,
    unique: true,
  })
  tenantId: Types.ObjectId;

  @Prop({ enum: ['shared', 'dedicated'], default: 'shared', required: true })
  mode: 'shared' | 'dedicated';

  /** Logical key resolved from deployment configuration/secret storage. */
  @Prop({ required: true, default: 'primary', trim: true })
  connectionKey: string;

  /** Optional database name; credentials remain outside MongoDB. */
  @Prop({ trim: true })
  databaseName?: string;

  @Prop({
    enum: ['ready', 'moving', 'maintenance'],
    default: 'ready',
    required: true,
  })
  status: 'ready' | 'moving' | 'maintenance';
}

export const TenantDatabaseLocationSchema = SchemaFactory.createForClass(
  TenantDatabaseLocation,
);
