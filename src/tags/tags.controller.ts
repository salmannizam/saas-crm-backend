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
import { TagsService } from './tags.service';
import { CreateTagDto } from './dto/create-tag.dto';
import { UpdateTagDto } from './dto/update-tag.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('tags')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.TAGS)
export class TagsController {
  constructor(private readonly tagsService: TagsService) {}

  @Permissions(PERMISSIONS.TAG_CREATE)
  @Post()
  create(@Body() dto: CreateTagDto, @Req() req: any) {
    return this.tagsService.create(dto, req.user);
  }

  @Permissions(PERMISSIONS.TAG_VIEW)
  @Get()
  findAll(@Query() query: any) {
    return this.tagsService.findAll(query);
  }

  @Permissions(PERMISSIONS.TAG_VIEW)
  @Get('module/:module')
  findByModule(@Param('module') module: string) {
    return this.tagsService.findByModule(module);
  }

  @Permissions(PERMISSIONS.TAG_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.tagsService.findOne(id);
  }

  @Permissions(PERMISSIONS.TAG_UPDATE)
  @Put(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTagDto, @Req() req: any) {
    return this.tagsService.update(id, dto, req.user);
  }

  @Permissions(PERMISSIONS.TAG_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.tagsService.delete(id, req.user);
  }

  // Super admin only — hard delete
  @Delete(':id/permanent')
  hardDelete(@Param('id') id: string, @Req() req: any) {
    if (!req.user.isSuperAdmin) {
      return {
        success: false,
        message: 'Only Tech Person can permanently delete',
      };
    }
    return this.tagsService.hardDelete(id, req.user);
  }
}
