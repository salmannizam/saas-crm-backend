import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  SettingsController,
  PublicSettingsController,
  WorkspaceSettingsController,
} from './settings.controller';
import { SettingsService } from './settings.service';
import { Settings, SettingsSchema } from './schemas/settings.schema';
import { WorkspaceCustomizationModule } from '../customization/workspace-customization';

@Global()
@Module({
  imports: [
    AuditLogsModule,
    MongooseModule.forFeature([
      { name: Settings.name, schema: SettingsSchema },
      { name: Tenant.name, schema: TenantSchema },
    ]),
    WorkspaceCustomizationModule,
  ],
  controllers: [
    SettingsController,
    PublicSettingsController,
    WorkspaceSettingsController,
  ],
  providers: [SettingsService],
  exports: [SettingsService], // Export for use in guards
})
export class SettingsModule {}
