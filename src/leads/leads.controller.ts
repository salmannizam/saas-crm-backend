import { LeadStatusDto, AssignLeadDto } from '../common/security/action-dtos';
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
} from '@nestjs/common';
import { LeadsService } from './leads.service';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { MergeLeadsDto } from './dto/merge-leads.dto';
import { UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';

@Controller('leads')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.LEADS)
export class LeadsController {
  constructor(private leadsService: LeadsService) {}

  @Permissions(PERMISSIONS.LEAD_CREATE)
  @Post()
  create(@Body() dto: CreateLeadDto, @Req() req: any) {
    return this.leadsService.create(dto, req.user);
  }

  @Permissions(PERMISSIONS.LEAD_VIEW)
  @Get('duplicates')
  findDuplicates(@Req() req: any) {
    return this.leadsService.findDuplicates(req.user);
  }

  @Permissions(PERMISSIONS.LEAD_UPDATE)
  @Post('merge')
  merge(@Body() dto: MergeLeadsDto, @Req() req: any) {
    return this.leadsService.mergeLeads(
      dto.masterId,
      dto.duplicateIds,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.LEAD_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.leadsService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.LEAD_EXPORT)
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="leads.csv"')
  exportCsv(@Req() req: any, @Query() query: any) {
    return this.leadsService.exportCsv(req.user, query);
  }

  @Permissions(PERMISSIONS.LEAD_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.leadsService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.LEAD_UPDATE)
  @Put(':id')
  update(@Param('id') id: string, @Body() dto: UpdateLeadDto, @Req() req: any) {
    return this.leadsService.update(id, dto, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.LEAD_UPDATE)
  @Put(':id/status')
  updateStatus(
    @Param('id') id: string,
    @Body() body: LeadStatusDto,
    @Req() req: any,
  ) {
    return this.leadsService.updateStatus(
      id,
      body.status as any,
      req.user.userId,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.LEAD_UPDATE)
  @Put(':id/assign')
  assignLead(
    @Param('id') id: string,
    @Body() body: AssignLeadDto,
    @Req() req: any,
  ) {
    return this.leadsService.assignLead(
      id,
      body.userId,
      req.user.userId,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.LEAD_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.leadsService.delete(id, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.CUSTOMER_CREATE)
  @Put(':id/convert')
  convert(@Param('id') id: string, @Req() req: any) {
    return this.leadsService.convertToCustomer(id, req.user.userId, req.user);
  }
}
