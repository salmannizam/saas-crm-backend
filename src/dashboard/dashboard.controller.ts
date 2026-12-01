import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { MODULES } from 'src/common/constants/modules';
import {
  ModuleEnabled,
  ModuleSources,
} from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('dashboard')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.DASHBOARD)
export class DashboardController {
  constructor(private dashboardService: DashboardService) {}

  @Permissions(PERMISSIONS.DASHBOARD_VIEW)
  @ModuleSources(
    { module: MODULES.LEADS, permission: PERMISSIONS.LEAD_VIEW },
    { module: MODULES.CUSTOMERS, permission: PERMISSIONS.CUSTOMER_VIEW },
    { module: MODULES.DEALS, permission: PERMISSIONS.DEAL_VIEW },
    { module: MODULES.TASKS, permission: PERMISSIONS.TASK_VIEW },
  )
  @Get('stats')
  getStats(@Req() req: any) {
    return this.dashboardService.getStats(req.user);
  }

  @Permissions(PERMISSIONS.DASHBOARD_VIEW)
  @ModuleSources(
    { module: MODULES.LEADS, permission: PERMISSIONS.LEAD_VIEW },
    { module: MODULES.DEALS, permission: PERMISSIONS.DEAL_VIEW },
    { module: MODULES.ACTIVITIES, permission: PERMISSIONS.ACTIVITY_VIEW },
    { module: MODULES.TASKS, permission: PERMISSIONS.TASK_VIEW },
  )
  @Get('overview')
  getOverview(@Req() req: any) {
    return this.dashboardService.getOverview(req.user);
  }

  @Permissions(PERMISSIONS.DASHBOARD_VIEW)
  @ModuleSources({ module: MODULES.DEALS, permission: PERMISSIONS.DEAL_VIEW })
  @Get('pipeline')
  getPipeline(@Req() req: any) {
    return this.dashboardService.getPipeline(req.user);
  }

  @Permissions(PERMISSIONS.DASHBOARD_VIEW)
  @ModuleSources({
    module: MODULES.ACTIVITIES,
    permission: PERMISSIONS.ACTIVITY_VIEW,
  })
  @Get('recent-activity')
  getRecentActivity(@Query('limit') limit: string, @Req() req: any) {
    return this.dashboardService.getRecentActivity(
      req.user,
      parseInt(limit) || 10,
    );
  }

  @Permissions(PERMISSIONS.DASHBOARD_VIEW)
  @ModuleSources({ module: MODULES.TASKS, permission: PERMISSIONS.TASK_VIEW })
  @Get('upcoming-tasks')
  getUpcomingTasks(@Query('days') days: string, @Req() req: any) {
    return this.dashboardService.getUpcomingTasks(
      req.user,
      parseInt(days) || 7,
    );
  }
}
