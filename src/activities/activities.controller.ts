import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ActivitiesService } from './activities.service';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('activities')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.ACTIVITIES)
export class ActivitiesController {
  constructor(private readonly activitiesService: ActivitiesService) {}

  @Permissions(PERMISSIONS.ACTIVITY_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.activitiesService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.ACTIVITY_VIEW)
  @Get('entity/:entityId')
  findByEntity(@Param('entityId') entityId: string, @Req() req: any) {
    return this.activitiesService.findByEntity(entityId, req.user);
  }

  @Permissions(PERMISSIONS.ACTIVITY_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.activitiesService.findOne(id, req.user);
  }
}
