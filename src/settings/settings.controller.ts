import {
  isConfiguredModuleEnabled,
  isSubscribedModuleEnabled,
} from '../common/security/module-access';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { ModulesDto } from '../common/security/action-dtos';
import { SkipTenantContext } from '../common/tenancy/skip-tenant-context.decorator';
import { MODULES as PUBLIC_MODULES } from '../common/constants/modules';
import {
  Body,
  Controller,
  Get,
  Put,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SettingsService } from './settings.service';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { MODULES } from 'src/common/constants/modules';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { Permissions } from 'src/common/decorators/permissions.decorator';
import {
  CUSTOMIZATION_PRESETS,
  WorkspaceCustomizationService,
} from '../customization/workspace-customization';

@Controller('settings')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.SETTINGS)
export class SettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly customization: WorkspaceCustomizationService,
  ) {}

  @Permissions(PERMISSIONS.SETTINGS_VIEW)
  @Get('customization')
  async getCustomization() {
    return { success: true, data: await this.customization.get() };
  }

  @Permissions(PERMISSIONS.SETTINGS_VIEW)
  @Get('customization/presets')
  getCustomizationPresets() {
    return { success: true, data: CUSTOMIZATION_PRESETS };
  }

  @Permissions(PERMISSIONS.SETTINGS_UPDATE)
  @Put('customization')
  async updateCustomization(@Body() body: any, @Req() req: any) {
    return {
      success: true,
      data: await this.customization.update(body, req.user.userId),
    };
  }

  @Permissions(PERMISSIONS.SETTINGS_VIEW)
  @Get()
  get() {
    return this.settingsService.getSafeSettings();
  }

  @Permissions(PERMISSIONS.SETTINGS_VIEW)
  @Get('modules')
  getModules() {
    return this.settingsService.getModules();
  }

  @Permissions(PERMISSIONS.SETTINGS_UPDATE)
  @Put()
  update(@Body() dto: UpdateSettingsDto, @Req() req: any) {
    return this.settingsService.update(
      dto,
      req.user.userId,
      req.user.permissions.includes(PERMISSIONS.SETTINGS_UPDATE),
    );
  }

  @Permissions(PERMISSIONS.SETTINGS_UPDATE)
  @Put('modules')
  updateModules(@Body() body: ModulesDto, @Req() req: any) {
    return this.settingsService.updateModules(
      body.modules,
      req.user.userId,
      req.user.permissions.includes(PERMISSIONS.SETTINGS_UPDATE),
    );
  }

  @Permissions(PERMISSIONS.SETTINGS_UPDATE)
  @Post('reset')
  reset(@Req() req: any) {
    return this.settingsService.resetToDefaults(
      req.user.userId,
      req.user.permissions.includes(PERMISSIONS.SETTINGS_UPDATE),
    );
  }
}

@Controller('settings')
@SkipTenantContext()
export class PublicSettingsController {
  @Get('public')
  getPublic() {
    return {
      success: true,
      data: {
        companyName: process.env.PLATFORM_NAME || 'CRM',
        timezone: 'UTC',
        modules: Object.fromEntries(
          Object.values(PUBLIC_MODULES).map((key) => [key, true]),
        ),
      },
    };
  }
}

@Controller('settings')
@UseGuards(JwtAuthGuard)
export class WorkspaceSettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly customization: WorkspaceCustomizationService,
  ) {}
  @Get('workspace')
  async workspace(@Req() req: any) {
    const result: any = await this.settingsService.getPublicSettings();
    result.data.customization = await this.customization.get();
    const features = await this.subscriptions.workspaceFeatures(
      req.user.tenantId,
    );
    result.data.subscriptionAccess = {
      required: features !== null,
      allowed: features === null || features['crm.core'] === true,
    };
    for (const key of Object.keys(result.data.modules)) {
      result.data.modules[key] =
        isConfiguredModuleEnabled(
          key,
          result.data.modules,
          result.data.customization.hiddenModules,
        ) && isSubscribedModuleEnabled(key, features);
    }
    return result;
  }
}
