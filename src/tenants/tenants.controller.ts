import { RateLimit } from '../common/security/rate-limit.decorator';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { TenantsService } from './tenants.service';
import { SkipTenantContext } from '../common/tenancy/skip-tenant-context.decorator';

@Controller('tenants')
@UseGuards(JwtAuthGuard)
@SkipTenantContext()
export class TenantsController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Post()
  @RateLimit(5, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  create(@Body() dto: CreateTenantDto, @Req() req: any) {
    return this.tenantsService.create(dto, req.user.accountId);
  }

  @Get()
  list(@Req() req: any) {
    return this.tenantsService.list(req.user.accountId);
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: any) {
    return this.tenantsService.get(id, req.user.accountId);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateTenantDto,
    @Req() req: any,
  ) {
    return this.tenantsService.update(id, dto, req.user.accountId);
  }

  @Post(':id/suspend')
  suspend(@Param('id') id: string, @Req() req: any) {
    return this.tenantsService.suspend(id, req.user.accountId);
  }

  @Post(':id/reactivate')
  reactivate(@Param('id') id: string, @Req() req: any) {
    return this.tenantsService.reactivate(id, req.user.accountId);
  }

  @Post(':id/archive')
  archive(@Param('id') id: string, @Req() req: any) {
    return this.tenantsService.archive(id, req.user.accountId);
  }

  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.tenantsService.delete(id, req.user.accountId);
  }
}
