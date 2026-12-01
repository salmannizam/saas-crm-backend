import { DealStageDto } from '../common/security/action-dtos';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { DealsService } from './deals.service';
import { CreateDealDto } from './dto/create-deal.dto';
import { UpdateDealDto } from './dto/update-deal.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { MODULES } from 'src/common/constants/modules';

@Controller('deals')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.DEALS)
export class DealsController {
  constructor(private readonly dealsService: DealsService) {}

  @Permissions(PERMISSIONS.DEAL_CREATE)
  @Post()
  create(@Body() dto: CreateDealDto, @Req() req: any) {
    return this.dealsService.create(dto, req.user);
  }

  @Permissions(PERMISSIONS.DEAL_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.dealsService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.DEAL_EXPORT)
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="deals.csv"')
  exportCsv(@Req() req: any, @Query() query: any) {
    return this.dealsService.exportCsv(req.user, query);
  }

  @Permissions(PERMISSIONS.DEAL_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.dealsService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.DEAL_UPDATE)
  @Put(':id')
  update(@Param('id') id: string, @Body() dto: UpdateDealDto, @Req() req: any) {
    return this.dealsService.update(id, dto, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.DEAL_UPDATE)
  @Put(':id/stage')
  updateStage(
    @Param('id') id: string,
    @Body() body: DealStageDto,
    @Req() req: any,
  ) {
    return this.dealsService.updateStage(
      id,
      body.stage,
      req.user.userId,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.DEAL_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.dealsService.delete(id, req.user.userId, req.user);
  }
}
