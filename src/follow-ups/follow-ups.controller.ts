import { FollowUpStatusDto } from '../common/security/action-dtos';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { FollowUpsService } from './follow-ups.service';
import { CreateFollowUpDto } from './dto/create-follow-up.dto';
import { UpdateFollowUpDto } from './dto/update-follow-up.dto';

import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { Permissions } from 'src/common/decorators/permissions.decorator';
import { PERMISSIONS } from 'src/common/constants/permissions';

@Controller('follow-ups')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.FOLLOWUPS)
export class FollowUpsController {
  constructor(private readonly followUpsService: FollowUpsService) {}

  @Permissions(PERMISSIONS.FOLLOWUP_CREATE)
  @Post()
  create(@Body() dto: CreateFollowUpDto, @Req() req: any) {
    return this.followUpsService.create(dto, req.user);
  }

  @Permissions(PERMISSIONS.FOLLOWUP_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.followUpsService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.FOLLOWUP_VIEW)
  @Get('entity/:entityType/:entityId')
  findByEntity(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Req() req: any,
  ) {
    return this.followUpsService.findByEntity(entityType, entityId, req.user);
  }

  @Permissions(PERMISSIONS.FOLLOWUP_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.followUpsService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.FOLLOWUP_UPDATE)
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateFollowUpDto,
    @Req() req: any,
  ) {
    return this.followUpsService.update(id, dto, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.FOLLOWUP_UPDATE)
  @Put(':id/status')
  updateStatus(
    @Param('id') id: string,
    @Body() body: FollowUpStatusDto,
    @Req() req: any,
  ) {
    return this.followUpsService.updateStatus(
      id,
      body.status,
      req.user.userId,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.FOLLOWUP_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.followUpsService.delete(id, req.user.userId, req.user);
  }
}
