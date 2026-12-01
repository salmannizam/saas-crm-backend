import { Controller, Get, Param, Query } from '@nestjs/common';
import { CatalogService } from './catalog.service';

@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}
  @Get('products') products() {
    return this.catalogService
      .listProducts()
      .then((data) => ({ success: true, data }));
  }
  @Get('entitlements') entitlements() {
    return {
      success: true,
      data: this.catalogService.listEntitlementDefinitions(),
    };
  }
  @Get('plans') plans(@Query('productCode') productCode?: string) {
    return this.catalogService
      .listPlans(productCode)
      .then((data) => ({ success: true, data }));
  }
  @Get('plans/:id') plan(@Param('id') id: string) {
    return this.catalogService
      .getPlan(id)
      .then((data) => ({ success: true, data }));
  }
}
