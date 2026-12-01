import { hasCompanyRecordAccess } from '../common/security/record-access';
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Activity, ActivityDocument } from './schemas/activity.schema';
import { UsersService } from '../users/users.service';

@Injectable()
export class ActivitiesService {
  constructor(
    @InjectModel(Activity.name)
    private activityModel: Model<ActivityDocument>,
    private usersService: UsersService,
  ) {}

  async log(data: any) {
    return this.activityModel.create({
      ...data,
      userId: data.userId ? new Types.ObjectId(data.userId) : undefined,
    });
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 20,
      userId,
      type,
      entityType,
      entityId,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;

    const filter: any = {};

    // Hierarchy filter
    if (hasCompanyRecordAccess(currentUser)) {
      // Company record access; tenant and office filters still apply
    } else if (currentUser?.canViewHierarchy) {
      const subordinateIds = await this.usersService.getSubordinateIds(
        currentUser.userId,
      );
      const allowedIds = [currentUser.userId, ...subordinateIds];
      filter.userId = {
        $in: allowedIds.map((id: string) => new Types.ObjectId(id)),
      };
    } else if (currentUser) {
      filter.userId = new Types.ObjectId(currentUser.userId);
    }

    if (userId) {
      if (!Types.ObjectId.isValid(userId))
        throw new NotFoundException('Activity not found');
      const requestedUserId = new Types.ObjectId(userId);
      if (hasCompanyRecordAccess(currentUser)) {
        filter.userId = requestedUserId;
      } else if (currentUser?.canViewHierarchy) {
        const allowedIds = [
          currentUser.userId,
          ...(await this.usersService.getSubordinateIds(currentUser.userId)),
        ];
        filter.userId = allowedIds.some(
          (allowedId: string) => allowedId === userId,
        )
          ? requestedUserId
          : { $in: [] };
      } else {
        filter.userId =
          userId === currentUser?.userId ? requestedUserId : { $in: [] };
      }
    }
    if (type) filter.type = type;
    if (entityType) filter.entityType = entityType;
    if (entityId) {
      if (!Types.ObjectId.isValid(entityId))
        throw new NotFoundException('Activity not found');
      filter.entityId = new Types.ObjectId(entityId);
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.activityModel
        .find(filter)
        .populate('userId', 'firstName lastName email')
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.activityModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data: {
        items: data || [],
        meta: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
    };
  }

  async findByEntity(entityId: string, currentUser?: any) {
    const result = await this.findAll(
      { entityId, limit: 100, sortBy: 'createdAt', sortOrder: 'desc' },
      currentUser,
    );
    return { success: true, data: result.data.items };
  }

  async findOne(id: string, currentUser?: any) {
    if (!Types.ObjectId.isValid(id))
      throw new NotFoundException('Activity not found');
    const filter: any = { _id: new Types.ObjectId(id) };
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      if (currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        filter.userId = {
          $in: [currentUser.userId, ...subordinateIds].map(
            (userId: string) => new Types.ObjectId(userId),
          ),
        };
      } else {
        filter.userId = new Types.ObjectId(currentUser.userId);
      }
    }
    const activity = await this.activityModel
      .findOne(filter)
      .populate('userId', 'firstName lastName email')
      .exec();

    if (!activity) {
      throw new NotFoundException('Activity not found');
    }

    return {
      success: true,
      data: activity,
    };
  }
}
