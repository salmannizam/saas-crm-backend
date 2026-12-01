import { SkipTenantContext } from '../common/tenancy/skip-tenant-context.decorator';
import { RateLimit } from '../common/security/rate-limit.decorator';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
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
import { IntegrationsService } from './integrations.service';
import { CreateIntegrationDto } from './dto/create-integration.dto';
import { UpdateIntegrationDto } from './dto/update-integration.dto';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('integrations')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.INTEGRATIONS)
export class IntegrationsController {
  constructor(private readonly integrationsService: IntegrationsService) {}

  // ==================== CRUD ====================

  @Permissions(PERMISSIONS.INTEGRATION_CREATE)
  @Post()
  create(@Body() dto: CreateIntegrationDto, @Req() req: any) {
    return this.integrationsService.create(dto, req.user);
  }

  @Permissions(PERMISSIONS.INTEGRATION_VIEW)
  @Get()
  findAll(@Query() query: any) {
    return this.integrationsService.findAll(query);
  }

  @Permissions(PERMISSIONS.INTEGRATION_VIEW)
  @Get('stats')
  getStats(@Query('integrationId') integrationId?: string) {
    return this.integrationsService.getStats(integrationId);
  }

  @Permissions(PERMISSIONS.INTEGRATION_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.integrationsService.findOne(id);
  }

  @Permissions(PERMISSIONS.INTEGRATION_UPDATE)
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateIntegrationDto,
    @Req() req: any,
  ) {
    return this.integrationsService.update(id, dto, req.user);
  }

  @Permissions(PERMISSIONS.INTEGRATION_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.integrationsService.delete(id, req.user);
  }
}

@Controller('integrations/webhooks')
@SkipTenantContext()
export class IntegrationWebhooksController {
  constructor(private readonly integrationsService: IntegrationsService) {}
  @Post(':integrationId')
  @RateLimit(120, 60_000)
  @UseGuards(RateLimitGuard)
  receive(
    @Param('integrationId') id: string,
    @Body() body: unknown,
    @Req() req: any,
  ) {
    return this.integrationsService.receiveWebhook(
      id,
      body,
      req.rawBody,
      req.headers,
    );
  }
}
