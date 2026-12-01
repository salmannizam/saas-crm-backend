import { RateLimit } from '../common/security/rate-limit.decorator';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
import { Delete, Param, Query, Req } from '@nestjs/common';
import { CreateTemplateDto } from './dto/create-template.dto';
import { SendEmailDto } from './dto/send-email.dto';
import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';

import { EmailsService } from './emails.service';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { Permissions } from 'src/common/decorators/permissions.decorator';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';

@Controller('emails')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.EMAILS)
export class EmailsController {
  constructor(private readonly emailsService: EmailsService) {}

  @Permissions(PERMISSIONS.EMAIL_TEMPLATE_CREATE)
  @Post('templates')
  createTemplate(@Body() body: CreateTemplateDto) {
    return this.emailsService.createTemplate(body);
  }

  @Permissions(PERMISSIONS.EMAIL_TEMPLATE_VIEW)
  @Get('templates')
  getTemplates(@Query() query: any) {
    return this.emailsService.getTemplates(query);
  }

  @Permissions(PERMISSIONS.EMAIL_TEMPLATE_LOG_VIEW)
  @Get('logs')
  getLogs(@Query() query: any) {
    return this.emailsService.getLogs(query);
  }

  @Delete('templates/:id')
  @Permissions(PERMISSIONS.EMAIL_TEMPLATE_DELETE)
  deleteTemplate(@Param('id') id: string) {
    return this.emailsService.deleteTemplate(id);
  }

  @Permissions(PERMISSIONS.EMAIL_TEMPLATE_SEND)
  @Post('send')
  @RateLimit(10, 60000)
  @UseGuards(RateLimitGuard)
  send(@Body() body: SendEmailDto, @Req() req: any) {
    return this.emailsService.queueTemplateEmail(
      body.templateCode,
      body.to,
      body.variables || {},
      req.user.userId,
    );
  }
}
