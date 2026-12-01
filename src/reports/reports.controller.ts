import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { MODULES } from 'src/common/constants/modules';
import { PERMISSIONS } from 'src/common/constants/permissions';
import {
  ModuleEnabled,
  ModuleSources,
} from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('reports')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.REPORTS)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Permissions(PERMISSIONS.REPORT_VIEW)
  @ModuleSources(
    { module: MODULES.LEADS, permission: PERMISSIONS.LEAD_VIEW },
    { module: MODULES.CUSTOMERS, permission: PERMISSIONS.CUSTOMER_VIEW },
    { module: MODULES.DEALS, permission: PERMISSIONS.DEAL_VIEW },
    { module: MODULES.TASKS, permission: PERMISSIONS.TASK_VIEW },
  )
  @Get('summary')
  summary(@Query('range') range: string, @Req() req: any) {
    return this.reportsService.summary(req.user, range);
  }

  @Permissions(PERMISSIONS.REPORT_VIEW)
  @ModuleSources({ module: MODULES.LEADS, permission: PERMISSIONS.LEAD_VIEW })
  @Get('lead-sources')
  leadSources(@Query('range') range: string, @Req() req: any) {
    return this.reportsService.leadSources(req.user, range);
  }

  @Permissions(PERMISSIONS.REPORT_VIEW)
  @ModuleSources({ module: MODULES.DEALS, permission: PERMISSIONS.DEAL_VIEW })
  @Get('deal-pipeline')
  dealPipeline(@Query('range') range: string, @Req() req: any) {
    return this.reportsService.dealPipeline(req.user, range);
  }

  @Permissions(PERMISSIONS.REPORT_VIEW)
  @ModuleSources(
    { module: MODULES.LEADS, permission: PERMISSIONS.LEAD_VIEW },
    { module: MODULES.DEALS, permission: PERMISSIONS.DEAL_VIEW },
  )
  @Get('conversion')
  conversion(@Query('range') range: string, @Req() req: any) {
    return this.reportsService.conversionReport(req.user, range);
  }

  @Permissions(PERMISSIONS.REPORT_VIEW)
  @ModuleSources({ module: MODULES.DEALS, permission: PERMISSIONS.DEAL_VIEW })
  @Get('revenue')
  revenue(@Query('range') range: string, @Req() req: any) {
    return this.reportsService.revenueReport(req.user, range);
  }

  @Permissions(PERMISSIONS.REPORT_VIEW)
  @ModuleSources(
    { module: MODULES.LEADS, permission: PERMISSIONS.LEAD_VIEW },
    { module: MODULES.DEALS, permission: PERMISSIONS.DEAL_VIEW },
  )
  @Get('user-performance')
  userPerformance(@Query('range') range: string, @Req() req: any) {
    return this.reportsService.userPerformance(req.user, range);
  }
}
