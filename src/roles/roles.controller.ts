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

import { RolesService } from './roles.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';

import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { CreateRoleDto } from './dto/create-role.dto';
import { MODULES } from '../common/constants/modules';
import { ModuleEnabled } from '../common/decorators/module.decorator';
import { ModuleEnabledGuard } from '../common/guards/module.guard';

@Controller('roles')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.ROLES)
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Post()
  @Permissions(PERMISSIONS.ROLE_CREATE)
  async create(@Body() body: CreateRoleDto, @Req() req: any) {
    const data = await this.rolesService.createRole(body, {
      ...req.user,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { success: true, data, message: 'Role created' };
  }

  @Get()
  @Permissions(PERMISSIONS.ROLE_VIEW)
  async findAll(
    @Query('page') page: string = '1',
    @Query('limit') limit: string = '10',
    @Query('search') search?: string,
  ) {
    const data = await this.rolesService.findAll(
      parseInt(page, 10),
      parseInt(limit, 10),
      search,
    );
    return { success: true, data, message: 'Success' };
  }

  @Get('permissions')
  @Permissions(
    PERMISSIONS.ROLE_VIEW,
    PERMISSIONS.ROLE_CREATE,
    PERMISSIONS.ROLE_UPDATE,
  )
  permissionCatalog() {
    return {
      success: true,
      data: Object.values(PERMISSIONS),
      message: 'Success',
    };
  }

  @Get(':id')
  @Permissions(PERMISSIONS.ROLE_VIEW)
  async findOne(@Param('id') id: string) {
    const data = await this.rolesService.findById(id);
    return { success: true, data, message: 'Success' };
  }

  @Put(':id')
  @Permissions(PERMISSIONS.ROLE_UPDATE)
  async update(
    @Param('id') id: string,
    @Body() body: CreateRoleDto,
    @Req() req: any,
  ) {
    const data = await this.rolesService.update(id, body, {
      ...req.user,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { success: true, data, message: 'Role updated' };
  }

  @Delete(':id')
  @Permissions(PERMISSIONS.ROLE_DELETE)
  async delete(@Param('id') id: string, @Req() req: any) {
    await this.rolesService.delete(id, {
      ...req.user,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { success: true, data: null, message: 'Role deleted' };
  }
}
