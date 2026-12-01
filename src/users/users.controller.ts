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

import { UpdateUserDto } from './dto/update-user.dto';
import { ModuleEnabled } from '../common/decorators/module.decorator';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { CreateUserDto } from './dto/create-user.dto';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';

@Controller('users')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled('USERS')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  @Permissions(PERMISSIONS.USER_CREATE)
  async create(@Body() body: CreateUserDto, @Req() req: any) {
    const data = await this.usersService.createUser(body, req.user);
    return { success: true, data, message: 'User created' };
  }

  @Get()
  @Permissions(PERMISSIONS.USER_VIEW)
  async findAll(@Query() query: any, @Req() req: any) {
    const data = await this.usersService.findAll(query, req.user);
    return { success: true, data, message: 'Success' };
  }

  @Get(':id')
  @Permissions(PERMISSIONS.USER_VIEW)
  async findOne(@Param('id') id: string, @Req() req: any) {
    const data = await this.usersService.findById(id, req.user);
    return { success: true, data, message: 'Success' };
  }

  @Put(':id')
  @Permissions(PERMISSIONS.USER_UPDATE)
  async update(
    @Param('id') id: string,
    @Body() body: UpdateUserDto,
    @Req() req: any,
  ) {
    const data = await this.usersService.update(id, body, req.user);
    return { success: true, data, message: 'User updated' };
  }

  @Delete(':id')
  @Permissions(PERMISSIONS.USER_DELETE)
  async delete(@Param('id') id: string, @Req() req: any) {
    await this.usersService.delete(id, req.user);
    return { success: true, data: null, message: 'User deleted' };
  }
}
