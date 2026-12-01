import { requiresSubscription } from '../../subscriptions/subscription-policy';
import { isEssentialModule } from '../security/module-access';
import { runWithTenant } from '../tenancy/tenant-context';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SettingsService } from '../../settings/settings.service';
import { SubscriptionsService } from '../../subscriptions/subscriptions.service';

@Injectable()
export class ModuleEnabledGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private settingsService: SettingsService,
    private subscriptionsService: SubscriptionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const moduleName = this.reflector.getAllAndOverride<string>('module', [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!moduleName) {
      return true;
    }

    const user = context.switchToHttp().getRequest().user;
    const tenantId = user?.tenantId;
    if (!tenantId) return false;
    const sources =
      this.reflector.getAllAndOverride<
        { module: string; permission: string }[]
      >('moduleSources', [context.getHandler(), context.getClass()]) || [];
    for (const source of sources) {
      if (!user?.permissions?.includes(source.permission))
        throw new ForbiddenException(
          `Access to ${source.module.toLowerCase()} is required for this view`,
        );
      const enabled = await runWithTenant({ tenantId }, () =>
        this.settingsService.isModuleEnabled(source.module),
      );
      if (!enabled)
        throw new ForbiddenException(
          `The ${source.module.toLowerCase()} module is unavailable for this view`,
        );
      await this.subscriptionsService.assertTenantFeature(
        tenantId,
        'CRM',
        'crm.core',
      );
      await this.subscriptionsService.assertTenantFeature(
        tenantId,
        'CRM',
        `crm.${source.module.toLowerCase()}`,
      );
    }
    const essentialModule = isEssentialModule(moduleName);
    let enforceSubscription = false;
    if (tenantId && !essentialModule) {
      const hasSubscription =
        await this.subscriptionsService.hasAnySubscription(tenantId);
      enforceSubscription = !!hasSubscription || requiresSubscription();
      if (enforceSubscription) {
        await this.subscriptionsService.assertTenantEntitlement(
          tenantId,
          'CRM',
          'crm.core',
        );
        await this.subscriptionsService.assertTenantFeature(
          tenantId,
          'CRM',
          `crm.${moduleName.toLowerCase()}`,
        );
      }
    }

    const isEnabled = await runWithTenant({ tenantId }, () =>
      this.settingsService.isModuleEnabled(moduleName),
    );
    if (!isEnabled) return false;
    if (tenantId && enforceSubscription)
      await this.subscriptionsService.consumeTenantApiCall(tenantId, 'CRM');
    return true;
  }
}
