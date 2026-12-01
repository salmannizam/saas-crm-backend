import {
  Controller,
  Get,
  Post,
  Put,
  Query,
  Body,
  Param,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { ModuleEnabledGuard } from '../common/guards/module.guard';
import { ModuleEnabled } from '../common/decorators/module.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { CatalogItemsService } from './catalog-items.service';
import {
  CreateCatalogItemDto,
  UpdateCatalogItemDto,
} from './dto/catalog-item.dto';
@Controller('quotations/catalog/items')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled('QUOTATIONS')
export class CatalogItemsController {
  constructor(private service: CatalogItemsService) {}
  @Get() @Permissions(PERMISSIONS.QUOTATION_CATALOG_VIEW) list(
    @Query() query: any,
  ) {
    return this.service.list(query);
  }
  @Post() @Permissions(PERMISSIONS.QUOTATION_CATALOG_CREATE) create(
    @Body() body: CreateCatalogItemDto,
    @Req() req: any,
  ) {
    return this.service.create(body, req.user);
  }
  @Put(':id') @Permissions(PERMISSIONS.QUOTATION_CATALOG_UPDATE) update(
    @Param('id') id: string,
    @Body() body: UpdateCatalogItemDto,
    @Req() req: any,
  ) {
    return this.service.update(id, body, req.user);
  }
}
