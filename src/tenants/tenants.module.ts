import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';
import { Tenant, TenantSchema } from './schemas/tenant.schema';
import { TenantEvent, TenantEventSchema } from './schemas/tenant-event.schema';
import { MembershipsModule } from '../memberships/memberships.module';
import { RolesModule } from '../roles/roles.module';
import { OfficesModule } from '../offices/offices.module';
import {
  TenantDatabaseLocation,
  TenantDatabaseLocationSchema,
} from './schemas/tenant-database-location.schema';
import { TenantDatabaseResolver } from './tenant-database-resolver.service';

@Module({
  imports: [
    MembershipsModule,
    RolesModule,
    OfficesModule,
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: TenantEvent.name, schema: TenantEventSchema },
      {
        name: TenantDatabaseLocation.name,
        schema: TenantDatabaseLocationSchema,
      },
    ]),
  ],
  controllers: [TenantsController],
  providers: [TenantsService, TenantDatabaseResolver],
  exports: [TenantsService, TenantDatabaseResolver],
})
export class TenantsModule {}
