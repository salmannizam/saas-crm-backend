import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { getTenantContext } from '../common/tenancy/tenant-context';
import { User } from '../users/schemas/user.schema';
import {
  Notification,
  NotificationDocument,
  NotificationType,
} from './schemas/notification.schema';
import { CreateNotificationDto } from './dto/create-notification.dto';

@Injectable()
export class NotificationsService {
  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {}
  private tenantId() {
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId) throw new ForbiddenException('Company context is required');
    return new Types.ObjectId(tenantId);
  }
  private objectId(id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid notification or user ID');
    return new Types.ObjectId(id);
  }
  private own(userId: string): any {
    return {
      tenantId: this.tenantId(),
      userId: this.objectId(userId),
      $or: [{ expiresAt: { $gt: new Date() } }, { expiresAt: null }],
    };
  }
  private content(data: Omit<CreateNotificationDto, 'userId'>) {
    const title = data.title?.trim();
    const message = data.message?.trim();
    if (!title || title.length > 160 || !message || message.length > 2000)
      throw new BadRequestException(
        'Notification title and message are required and must fit their length limits',
      );
    if (
      data.redirectUrl &&
      !/^\/(?:dashboard|notifications|leads|customers|contacts|deals|tasks|follow-ups|quotations|invoices|users|companies)(?:\/[a-f0-9]{24})?$/.test(
        data.redirectUrl,
      )
    )
      throw new BadRequestException(
        'Notification links must point to a supported workspace page',
      );
    return {
      title,
      message,
      type: data.type || NotificationType.INFO,
      redirectUrl: data.redirectUrl,
      metadata: data.metadata,
      expiresAt: new Date(Date.now() + 30 * 86400000),
    };
  }
  async create(data: CreateNotificationDto) {
    const result = await this.createBulk([data.userId], data);
    return {
      success: true,
      message: 'Notification created',
      data: result.data[0],
    };
  }
  async createBulk(
    userIds: string[],
    data: Omit<CreateNotificationDto, 'userId'>,
  ) {
    const tenantId = this.tenantId();
    const ids = [...new Set(userIds)].map((id) => this.objectId(id));
    if (!ids.length || ids.length > 100)
      throw new BadRequestException('Choose between 1 and 100 recipients');
    const content = this.content(data);
    const count = await this.users.countDocuments({
      tenantId,
      _id: { $in: ids },
      isActive: true,
    });
    if (count !== ids.length)
      throw new BadRequestException(
        'Every recipient must be an active user in this company',
      );
    const notifications = await this.notificationModel.insertMany(
      ids.map((userId) => ({ tenantId, userId, ...content })),
    );
    return {
      success: true,
      message: `Notification sent to ${notifications.length} users`,
      data: notifications,
    };
  }
  async findMyNotifications(userId: string, query: any = {}) {
    const page = Math.min(
      10000,
      Math.max(1, Math.floor(Number(query.page) || 1)),
    );
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(query.limit) || 20)),
    );
    const own = this.own(userId);
    const filter: any = { ...own };
    if (query.isRead !== undefined) {
      if (!['true', 'false', true, false].includes(query.isRead))
        throw new BadRequestException('isRead must be true or false');
      filter.isRead = query.isRead === 'true' || query.isRead === true;
    }
    if (query.type) {
      if (!Object.values(NotificationType).includes(query.type))
        throw new BadRequestException('Invalid notification type');
      filter.type = query.type;
    }
    const [data, total, unreadCount] = await Promise.all([
      this.notificationModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.notificationModel.countDocuments(filter),
      this.notificationModel.countDocuments({ ...own, isRead: false }),
    ]);
    return {
      success: true,
      data,
      meta: {
        total,
        unreadCount,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
  async getUnreadCount(userId: string) {
    return {
      success: true,
      data: {
        count: await this.notificationModel.countDocuments({
          ...this.own(userId),
          isRead: false,
        }),
      },
    };
  }
  async markAsRead(id: string, userId: string) {
    const notification = await this.notificationModel
      .findOneAndUpdate(
        { ...this.own(userId), _id: this.objectId(id) },
        { $set: { isRead: true } },
        { returnDocument: 'after' },
      )
      .exec();
    if (!notification) throw new NotFoundException('Notification not found');
    return { success: true, data: notification };
  }
  async markAllAsRead(userId: string) {
    const result = await this.notificationModel.updateMany(
      { ...this.own(userId), isRead: false },
      { $set: { isRead: true } },
    );
    return {
      success: true,
      message: `${result.modifiedCount} notifications marked as read`,
    };
  }
  async delete(id: string, userId: string) {
    const result = await this.notificationModel.deleteOne({
      ...this.own(userId),
      _id: this.objectId(id),
    });
    if (!result.deletedCount)
      throw new NotFoundException('Notification not found');
    return { success: true, message: 'Notification deleted' };
  }
  async findByUser(userId: string, query: any = {}) {
    return this.findMyNotifications(userId, query);
  }
}
