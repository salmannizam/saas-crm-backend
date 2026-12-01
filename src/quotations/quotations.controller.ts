import { QuotationStatusDto } from '../common/security/action-dtos';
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
import { QuotationsService } from './quotations.service';
import { CreateQuotationDto } from './dto/create-quotation.dto';
import { UpdateQuotationDto } from './dto/update-quotation.dto';

import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { Permissions } from 'src/common/decorators/permissions.decorator';
import { PERMISSIONS } from 'src/common/constants/permissions';

@Controller('quotations')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.QUOTATIONS)
export class QuotationsController {
  constructor(private readonly quotationsService: QuotationsService) {}

  @Permissions(PERMISSIONS.QUOTATION_CREATE)
  @Post()
  create(@Body() dto: CreateQuotationDto, @Req() req: any) {
    return this.quotationsService.create(dto, req.user);
  }

  @Permissions(PERMISSIONS.QUOTATION_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.quotationsService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.QUOTATION_VIEW)
  @Get('customer/:customerId')
  findByCustomer(@Param('customerId') customerId: string, @Req() req: any) {
    return this.quotationsService.findByCustomer(customerId, req.user);
  }

  @Permissions(PERMISSIONS.QUOTATION_VIEW)
  @Get('deal/:dealId')
  findByDeal(@Param('dealId') dealId: string, @Req() req: any) {
    return this.quotationsService.findByDeal(dealId, req.user);
  }

  @Permissions(PERMISSIONS.QUOTATION_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.quotationsService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.QUOTATION_UPDATE)
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateQuotationDto,
    @Req() req: any,
  ) {
    return this.quotationsService.update(id, dto, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.QUOTATION_UPDATE)
  @Put(':id/status')
  updateStatus(
    @Param('id') id: string,
    @Body() body: QuotationStatusDto,
    @Req() req: any,
  ) {
    return this.quotationsService.updateStatus(
      id,
      body.status,
      req.user.userId,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.QUOTATION_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.quotationsService.delete(id, req.user.userId, req.user);
  }
}
