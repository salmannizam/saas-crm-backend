import { Post } from '@nestjs/common';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { MergeCustomersDto } from './dto/merge-customers.dto';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { CustomersService } from './customers.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { MODULES } from 'src/common/constants/modules';

@Controller('customers')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.CUSTOMERS)
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Post()
  @Permissions(PERMISSIONS.CUSTOMER_CREATE)
  async create(@Body() dto: CreateCustomerDto, @Req() req: any) {
    return {
      success: true,
      data: await this.customersService.create({
        ...dto,
        ownerId: req.user.userId,
      }),
    };
  }

  @Permissions(PERMISSIONS.CUSTOMER_VIEW)
  @Get('duplicates')
  findDuplicates(@Req() req: any) {
    return this.customersService.findDuplicates(req.user);
  }

  @Permissions(PERMISSIONS.CUSTOMER_UPDATE)
  @Post('merge')
  merge(@Body() dto: MergeCustomersDto, @Req() req: any) {
    return this.customersService.mergeCustomers(
      dto.masterId,
      dto.duplicateIds,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.CUSTOMER_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.customersService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.CUSTOMER_EXPORT)
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="customers.csv"')
  exportCsv(@Req() req: any, @Query() query: any) {
    return this.customersService.exportCsv(req.user, query);
  }

  @Permissions(PERMISSIONS.CUSTOMER_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.customersService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.CUSTOMER_UPDATE)
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() body: UpdateCustomerDto,
    @Req() req: any,
  ) {
    return this.customersService.update(id, body, req.user);
  }

  @Permissions(PERMISSIONS.CUSTOMER_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.customersService.delete(id, req.user);
  }
}
