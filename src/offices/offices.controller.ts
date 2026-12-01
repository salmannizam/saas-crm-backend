import { ModuleEnabled } from '../common/decorators/module.decorator';
import { ModuleEnabledGuard } from '../common/guards/module.guard';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { SaveOfficeDto } from './dto/save-office.dto';
import { PartialType } from '@nestjs/mapped-types';
import { OfficesService } from './offices.service';

class UpdateOfficeDto extends PartialType(SaveOfficeDto) {}

@Controller('offices')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled('OFFICES')
export class OfficesController {
  constructor(private readonly officesService: OfficesService) {}
  @Get() @Permissions(PERMISSIONS.OFFICE_VIEW) list() {
    return this.officesService.list();
  }
  @Post() @Permissions(PERMISSIONS.OFFICE_CREATE) create(
    @Body() dto: SaveOfficeDto,
  ) {
    return this.officesService.create(dto);
  }
  @Patch(':id') @Permissions(PERMISSIONS.OFFICE_UPDATE) update(
    @Param('id') id: string,
    @Body() dto: UpdateOfficeDto,
  ) {
    return this.officesService.update(id, dto);
  }
}
