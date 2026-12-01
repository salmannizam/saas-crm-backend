import { literalSearch } from '../common/security/query-safety.pipe';
import { Types } from 'mongoose';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { AuditLogsService } from './audit-logs.service';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('audit-logs')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.AUDIT_LOGS)
export class AuditLogsController {
  constructor(private readonly auditLogsService: AuditLogsService) {}

  @Permissions(PERMISSIONS.AUDIT_LOG_VIEW)
  @Get()
  findAll(
    @Query('module') module?: string,
    @Query('action') action?: string,
    @Query('page') page = '1',
    @Query('limit') limit = '50',
    @Query('search') search?: string,
  ) {
    const filter: any = {};

    if (module) {
      filter.module = module;
    }

    if (action) {
      filter.action = action;
    }

    if (search?.trim()) {
      const pattern = { $regex: literalSearch(search), $options: 'i' };
      filter.$or = [
        'module',
        'action',
        'entityType',
        'metadata.changedFields',
      ].map((field) => ({ [field]: pattern }));
      if (Types.ObjectId.isValid(search.trim()))
        filter.$or.push({ entityId: new Types.ObjectId(search.trim()) });
    }
    return this.auditLogsService.findAll(filter, Number(page), Number(limit));
  }

  @Permissions(PERMISSIONS.AUDIT_LOG_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.auditLogsService.findOne(id);
  }
}
