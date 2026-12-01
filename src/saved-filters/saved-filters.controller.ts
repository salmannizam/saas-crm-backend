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
import { SavedFiltersService } from './saved-filters.service';
import { CreateSavedFilterDto } from './dto/create-saved-filter.dto';
import { UpdateSavedFilterDto } from './dto/update-saved-filter.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('saved-filters')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.SAVED_FILTERS)
export class SavedFiltersController {
  constructor(private readonly savedFiltersService: SavedFiltersService) {}

  @Permissions(PERMISSIONS.SAVED_FILTER_CREATE)
  @Post()
  create(@Body() dto: CreateSavedFilterDto, @Req() req: any) {
    return this.savedFiltersService.create(dto, req.user.userId);
  }

  @Permissions(PERMISSIONS.SAVED_FILTER_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.savedFiltersService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.SAVED_FILTER_VIEW)
  @Get('module/:module')
  findByModule(@Param('module') module: string, @Req() req: any) {
    return this.savedFiltersService.findByModule(module, req.user);
  }

  @Permissions(PERMISSIONS.SAVED_FILTER_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.savedFiltersService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.SAVED_FILTER_UPDATE)
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateSavedFilterDto,
    @Req() req: any,
  ) {
    return this.savedFiltersService.update(id, dto, req.user);
  }

  @Permissions(PERMISSIONS.SAVED_FILTER_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.savedFiltersService.delete(id, req.user);
  }
}
