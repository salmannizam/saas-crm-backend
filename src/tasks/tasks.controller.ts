import { TaskStatusDto } from '../common/security/action-dtos';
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
import { TasksService } from './tasks.service';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { MODULES } from 'src/common/constants/modules';

@Controller('tasks')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.TASKS)
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Permissions(PERMISSIONS.TASK_CREATE)
  @Post()
  create(@Body() dto: CreateTaskDto, @Req() req: any) {
    return this.tasksService.create(dto, req.user);
  }

  @Permissions(PERMISSIONS.TASK_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.tasksService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.TASK_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.tasksService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.TASK_UPDATE)
  @Put(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTaskDto, @Req() req: any) {
    return this.tasksService.update(id, dto, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.TASK_UPDATE)
  @Put(':id/status')
  updateStatus(
    @Param('id') id: string,
    @Body() body: TaskStatusDto,
    @Req() req: any,
  ) {
    return this.tasksService.updateStatus(
      id,
      body.status,
      req.user.userId,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.TASK_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.tasksService.delete(id, req.user.userId, req.user);
  }
}
