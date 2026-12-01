import { RecordPaymentDto } from '../common/security/action-dtos';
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
import { InvoicesService } from './invoices.service';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { UpdateInvoiceDto } from './dto/update-invoice.dto';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { MODULES } from 'src/common/constants/modules';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('invoices')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.INVOICES)
export class InvoicesController {
  constructor(private readonly invoicesService: InvoicesService) {}

  @Permissions(PERMISSIONS.INVOICE_CREATE)
  @Post()
  create(@Body() dto: CreateInvoiceDto, @Req() req: any) {
    return this.invoicesService.create(dto, req.user);
  }

  @Permissions(PERMISSIONS.INVOICE_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.invoicesService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.INVOICE_VIEW)
  @Get('overdue')
  getOverdue(@Req() req: any) {
    return this.invoicesService.getOverdue(req.user);
  }

  @Permissions(PERMISSIONS.INVOICE_VIEW)
  @Get('customer/:customerId')
  findByCustomer(@Param('customerId') customerId: string, @Req() req: any) {
    return this.invoicesService.findByCustomer(customerId, req.user);
  }

  @Permissions(PERMISSIONS.INVOICE_VIEW)
  @Get('quotation/:quotationId')
  findByQuotation(@Param('quotationId') quotationId: string, @Req() req: any) {
    return this.invoicesService.findByQuotation(quotationId, req.user);
  }

  @Permissions(PERMISSIONS.INVOICE_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.invoicesService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.INVOICE_UPDATE)
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateInvoiceDto,
    @Req() req: any,
  ) {
    return this.invoicesService.update(id, dto, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.INVOICE_UPDATE)
  @Put(':id/payment')
  recordPayment(
    @Param('id') id: string,
    @Body() body: RecordPaymentDto,
    @Req() req: any,
  ) {
    return this.invoicesService.recordPayment(
      id,
      body.amount,
      req.user.userId,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.INVOICE_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.invoicesService.delete(id, req.user.userId, req.user);
  }
}
