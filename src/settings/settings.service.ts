import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { tenantWrite } from '../common/tenancy/tenant-write';
import {
  isConfiguredModuleEnabled,
  isEssentialModule,
} from '../common/security/module-access';
import { getTenantContext } from '../common/tenancy/tenant-context';
import { Tenant } from '../tenants/schemas/tenant.schema';
import {
  Injectable,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Settings, SettingsDocument } from './schemas/settings.schema';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { MODULES } from '../common/constants/modules';

// Default modules configuration (all enabled by default)
const DEFAULT_MODULES = Object.fromEntries(
  Object.values(MODULES).map((key) => [key, true]),
);

@Injectable()
export class SettingsService {
  constructor(
    @InjectModel(Settings.name)
    private settingsModel: Model<SettingsDocument>,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    private readonly auditLogs: AuditLogsService,
  ) {}

  async getSettings() {
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId) throw new ForbiddenException('Company context is required');
    const tenant = await this.tenants.findById(tenantId).lean();

    let settings = await this.settingsModel.findOne().lean();

    if (!settings) {
      settings = (
        await this.settingsModel.create({
          companyName: tenant?.name || 'My CRM',
          modules: DEFAULT_MODULES,
          timezone: 'UTC',
        })
      ).toObject();
    }

    // Merge with defaults to ensure new modules are included
    const mergedModules = { ...DEFAULT_MODULES, ...settings.modules };

    return {
      success: true,
      data: {
        ...settings,
        companyName: tenant?.name || settings.companyName,
        currency: tenant?.settings?.currency || 'USD',
        timezone: tenant?.settings?.timezone || settings.timezone || 'UTC',
        modules: mergedModules,
      },
    };
  }

  async getSafeSettings() {
    const result = await this.getSettings();
    const data: any = { ...result.data, smtp: { ...result.data.smtp } };
    delete data.smtp.password;
    return { success: true, data };
  }

  async getPublicSettings() {
    // For frontend before login — only public info
    const result = await this.getSettings();
    const { smtp, storage, preferences, ...publicData } = result.data;
    return {
      success: true,
      data: publicData,
    };
  }

  async getModules() {
    const result = await this.getSettings();
    return {
      success: true,
      data: result.data.modules,
    };
  }

  private async auditedChange<T>(
    userId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId) throw new ForbiddenException('Company context is required');
    return tenantWrite(this.tenants, tenantId, async () => {
      const before = (await this.getSettings()).data;
      const result = await work();
      const after = (await this.getSettings()).data;
      await this.auditLogs.configurationChange(
        userId,
        'CompanySettings',
        before,
        after,
      );
      return result;
    });
  }

  async update(
    data: UpdateSettingsDto,
    userId: string,
    canManageSettings: boolean,
  ) {
    if (!canManageSettings)
      throw new ForbiddenException('Settings update permission is required');
    return this.auditedChange(userId, () =>
      this.updateLocked(data, userId, canManageSettings),
    );
  }

  private async updateLocked(
    data: UpdateSettingsDto,
    userId: string,
    canManageSettings: boolean,
  ) {
    // Only super admin can change modules
    if (data.modules && !canManageSettings) {
      throw new ForbiddenException('Settings update permission is required');
    }

    // Validate module names
    if (data.modules) {
      if (data.modules.SETTINGS === false || data.modules.COMPANY === false)
        throw new BadRequestException(
          'Company and settings modules must remain available',
        );
      const validModules = Object.values(MODULES);
      for (const key of Object.keys(data.modules)) {
        if (
          !validModules.includes(key as any) ||
          typeof data.modules[key] !== 'boolean'
        ) {
          throw new BadRequestException(`Invalid module name: ${key}`);
        }
      }
    }

    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId) throw new ForbiddenException('Company context is required');
    const updateData: any = { ...data, updatedBy: userId };
    delete updateData.currency;
    const tenantChanges: Record<string, string> = {};
    if (data.companyName) tenantChanges.name = data.companyName.trim();
    if (data.currency) tenantChanges['settings.currency'] = data.currency;
    if (data.timezone) tenantChanges['settings.timezone'] = data.timezone;
    if (Object.keys(tenantChanges).length)
      await this.tenants.updateOne({ _id: tenantId }, { $set: tenantChanges });

    if (data.smtp) {
      delete updateData.smtp;
      for (const [key, value] of Object.entries(data.smtp)) {
        if (key === 'password' && !value) continue;
        updateData[`smtp.${key}`] = value;
      }
    }

    const settings = await this.settingsModel.findOneAndUpdate(
      {},
      { $set: updateData },
      { returnDocument: 'after', upsert: true },
    );

    return {
      success: true,
      message: 'Settings updated successfully',
      data: {
        ...settings.toObject(),
        smtp: { ...settings.smtp, password: undefined },
      },
    };
  }

  async isModuleEnabled(module: string): Promise<boolean> {
    if (isEssentialModule(module)) return true;
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId) return false;
    // This helper also runs in reminder/configuration transactions: read sequentially.
    const settings = await this.settingsModel.findOne().lean();
    const tenant = await this.tenants
      .findById(tenantId)
      .select('settings.customization')
      .lean();
    if (!tenant) return false;
    const customization = tenant.settings?.customization as
      | { hiddenModules?: string[] }
      | undefined;
    return isConfiguredModuleEnabled(
      module,
      settings?.modules,
      customization?.hiddenModules,
    );
  }

  // Bulk enable/disable modules (super admin only)
  async updateModules(
    modules: Record<string, boolean>,
    userId: string,
    canManageSettings: boolean,
  ) {
    if (!canManageSettings)
      throw new ForbiddenException('Settings update permission is required');
    return this.auditedChange(userId, () =>
      this.updateModulesLocked(modules, userId, canManageSettings),
    );
  }

  private async updateModulesLocked(
    modules: Record<string, boolean>,
    userId: string,
    canManageSettings: boolean,
  ) {
    if (!canManageSettings)
      throw new ForbiddenException('Settings update permission is required');
    if (modules.SETTINGS === false || modules.COMPANY === false)
      throw new BadRequestException(
        'Company and settings modules must remain available',
      );
    if (
      Object.entries(modules).some(
        ([key, value]) =>
          !Object.values(MODULES).includes(key as any) ||
          typeof value !== 'boolean',
      )
    )
      throw new BadRequestException('Invalid module settings');
    const settings = await this.settingsModel.findOneAndUpdate(
      {},
      { $set: { modules, updatedBy: userId } },
      { returnDocument: 'after', upsert: true },
    );

    return {
      success: true,
      message: 'Module settings updated',
      data: settings.modules,
    };
  }

  // Reset to defaults (super admin only)
  async resetToDefaults(userId: string, canManageSettings: boolean) {
    if (!canManageSettings)
      throw new ForbiddenException('Settings update permission is required');
    return this.auditedChange(userId, () =>
      this.resetToDefaultsLocked(userId, canManageSettings),
    );
  }

  private async resetToDefaultsLocked(
    userId: string,
    canManageSettings: boolean,
  ) {
    if (!canManageSettings)
      throw new ForbiddenException('Settings update permission is required');
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId) throw new ForbiddenException('Company context is required');
    const tenant = await this.tenants.findById(tenantId).select('name').lean();
    const settings = await this.settingsModel.findOneAndUpdate(
      {},
      {
        $set: {
          modules: DEFAULT_MODULES,
          companyName: tenant?.name || 'My CRM',
          dateFormat: 'MM/DD/YYYY',
          theme: 'system',
          updatedBy: userId,
        },
      },
      { returnDocument: 'after', upsert: true },
    );

    return {
      success: true,
      message: 'Settings reset to defaults',
      data: {
        ...settings.toObject(),
        smtp: { ...settings.smtp, password: undefined },
      },
    };
  }
}
