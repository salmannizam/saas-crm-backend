import { RateLimit } from '../common/security/rate-limit.decorator';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
import { BulkNotificationDto } from '../common/security/action-dtos';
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
import { NotificationsService } from './notifications.service';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { MODULES } from 'src/common/constants/modules';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { PermissionsGuard } from 'src/common/guards/permissions.guard';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('notifications')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.NOTIFICATIONS)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  // Admin only — create notification for any user
  @Permissions(PERMISSIONS.NOTIFICATION_CREATE)
  @RateLimit(20, 60000)
  @UseGuards(RateLimitGuard)
  @Post()
  create(@Body() dto: CreateNotificationDto) {
    return this.notificationsService.create(dto);
  }

  // Admin only — bulk create
  @Permissions(PERMISSIONS.NOTIFICATION_CREATE)
  @RateLimit(5, 60000)
  @UseGuards(RateLimitGuard)
  @Post('bulk')
  createBulk(@Body() body: BulkNotificationDto) {
    return this.notificationsService.createBulk(body.userIds, body.data);
  }

  @Permissions(PERMISSIONS.NOTIFICATION_VIEW)
  @Get()
  findMyNotifications(@Query() query: any, @Req() req: any) {
    return this.notificationsService.findMyNotifications(
      req.user.userId,
      query,
    );
  }

  @Permissions(PERMISSIONS.NOTIFICATION_VIEW)
  @Get('unread-count')
  getUnreadCount(@Req() req: any) {
    return this.notificationsService.getUnreadCount(req.user.userId);
  }

  @Permissions(PERMISSIONS.NOTIFICATION_UPDATE)
  @Put(':id/read')
  markAsRead(@Param('id') id: string, @Req() req: any) {
    return this.notificationsService.markAsRead(id, req.user.userId);
  }

  @Permissions(PERMISSIONS.NOTIFICATION_UPDATE)
  @Put('read-all')
  markAllAsRead(@Req() req: any) {
    return this.notificationsService.markAllAsRead(req.user.userId);
  }

  @Permissions(PERMISSIONS.NOTIFICATION_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.notificationsService.delete(id, req.user.userId);
  }
}
