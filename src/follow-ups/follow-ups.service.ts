import { hasCompanyRecordAccess } from '../common/security/record-access';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  FollowUp,
  FollowUpDocument,
  FollowUpStatus,
} from './schemas/follow-up.schema';
import { CreateFollowUpDto } from './dto/create-follow-up.dto';
import { UpdateFollowUpDto } from './dto/update-follow-up.dto';
import { UsersService } from '../users/users.service';
import { ActivitiesService } from '../activities/activities.service';
import { ActivityType } from 'src/activities/schemas/activity.schema';
import { Lead } from '../leads/schemas/lead.schema';
import { Customer } from '../customers/schemas/customer.schema';
import { Deal } from '../deals/schemas/deal.schema';
import { Contact } from '../contacts/schemas/contact.schema';
import { Task } from '../tasks/schemas/task.schema';

@Injectable()
export class FollowUpsService {
  constructor(
    @InjectModel(FollowUp.name)
    private followUpModel: Model<FollowUpDocument>,
    @InjectModel(Lead.name) private leadModel: Model<Lead>,
    @InjectModel(Customer.name) private customerModel: Model<Customer>,
    @InjectModel(Deal.name) private dealModel: Model<Deal>,
    @InjectModel(Contact.name) private contactModel: Model<Contact>,
    @InjectModel(Task.name) private taskModel: Model<Task>,
    private usersService: UsersService,
    private activitiesService: ActivitiesService,
  ) {}

  async create(data: CreateFollowUpDto, currentUser: any) {
    await this.usersService.assertActiveTenantMember(
      data.assignedTo || currentUser.userId,
      currentUser.tenantId,
    );
    await this.assertEntityAvailable(data.entityType, data.entityId);
    const followUp = await this.followUpModel.create({
      ...data,
      assignedTo: new Types.ObjectId(data.assignedTo || currentUser.userId),
      createdBy: new Types.ObjectId(currentUser.userId),
      entityId: new Types.ObjectId(data.entityId),
      followUpDate: new Date(data.followUpDate),
    });

    await this.activitiesService.log({
      type: ActivityType.FOLLOW_UP_CREATED, // Reuse or create FOLLOW_UP_CREATED
      userId: new Types.ObjectId(currentUser.userId),
      entityId: followUp._id,
      entityType: 'FollowUp',
      metadata: { title: followUp.title, entityType: data.entityType },
    });

    return {
      success: true,
      message: 'Follow-up created successfully',
      data: followUp,
    };
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 20,
      status,
      assignedTo,
      entityType,
      entityId,
      search,
      sortBy = 'followUpDate',
      sortOrder = 'asc',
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
      filter.$or = [
        {
          assignedTo: {
            $in: allowedIds.map((id: string) => new Types.ObjectId(id)),
          },
        },
        {
          createdBy: {
            $in: allowedIds.map((id: string) => new Types.ObjectId(id)),
          },
        },
      ];
    } else if (currentUser) {
      filter.$or = [
        { assignedTo: new Types.ObjectId(currentUser.userId) },
        { createdBy: new Types.ObjectId(currentUser.userId) },
      ];
    }

    if (status) filter.status = status;
    if (assignedTo) filter.assignedTo = new Types.ObjectId(assignedTo);
    if (entityType) filter.entityType = entityType.toUpperCase();
    if (entityId) filter.entityId = new Types.ObjectId(entityId);

    if (search) {
      const searchFilter = {
        $or: [
          { title: { $regex: literalSearch(search), $options: 'i' } },
          { notes: { $regex: literalSearch(search), $options: 'i' } },
        ],
      };

      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, searchFilter];
        delete filter.$or;
      } else {
        filter.$or = searchFilter.$or;
      }
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.followUpModel
        .find(filter)
        .populate('assignedTo', 'firstName lastName email')
        .populate('createdBy', 'firstName lastName email')
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.followUpModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data: {
        items: data,
        meta: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
    };
  }

  async findOne(id: string, currentUser?: any) {
    const followUp = await this.followUpModel
      .findById(id)
      .populate('assignedTo', 'firstName lastName email')
      .populate('createdBy', 'firstName lastName email')
      .exec();

    if (!followUp) {
      throw new NotFoundException('Follow-up not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner =
        followUp.assignedTo?._id?.toString() === currentUser.userId ||
        followUp.createdBy?._id?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to this follow-up',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const assignedToId = followUp.assignedTo?._id?.toString();
        const createdById = followUp.createdBy?._id?.toString();

        const isSubordinate = subordinateIds.some(
          (id) => id === assignedToId || id === createdById,
        );
        if (!isSubordinate) {
          throw new ForbiddenException(
            'You do not have access to this follow-up',
          );
        }
      }
    }

    return {
      success: true,
      data: followUp,
    };
  }

  async update(
    id: string,
    data: UpdateFollowUpDto,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    const previous: any = (await this.findOne(id, currentUser)).data;
    if (data.assignedTo)
      await this.usersService.assertActiveTenantMember(
        data.assignedTo,
        currentUser?.tenantId,
      );
    await this.assertEntityAvailable(
      data.entityType || previous.entityType,
      data.entityId || String(previous.entityId?._id || previous.entityId),
    );

    const updateData: any = { ...data, updatedAt: new Date() };
    if (data.assignedTo)
      updateData.assignedTo = new Types.ObjectId(data.assignedTo);
    if (data.entityId) updateData.entityId = new Types.ObjectId(data.entityId);
    if (data.followUpDate)
      updateData.followUpDate = new Date(data.followUpDate);

    const followUp = await this.followUpModel
      .findByIdAndUpdate(id, updateData, { returnDocument: 'after' })
      .populate('assignedTo', 'firstName lastName email');

    if (!followUp) {
      throw new NotFoundException('Follow-up not found');
    }

    await this.activitiesService.log({
      type: ActivityType.FOLLOW_UP_UPDATED,
      userId: new Types.ObjectId(userId),
      entityId: followUp._id,
      entityType: 'FollowUp',
      metadata: { title: followUp.title },
    });

    return {
      success: true,
      message: 'Follow-up updated successfully',
      data: followUp,
    };
  }

  async updateStatus(
    id: string,
    status: FollowUpStatus,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    await this.findOne(id, currentUser);

    const followUp = await this.followUpModel.findByIdAndUpdate(
      id,
      { status, updatedAt: new Date() },
      { returnDocument: 'after' },
    );

    if (!followUp) {
      throw new NotFoundException('Follow-up not found');
    }

    await this.activitiesService.log({
      type: ActivityType.FOLLOW_UP_UPDATED,
      userId: new Types.ObjectId(userId),
      entityId: followUp._id,
      entityType: 'FollowUp',
      metadata: { status },
    });

    return {
      success: true,
      message: `Follow-up status updated to ${status}`,
      data: followUp,
    };
  }

  async delete(id: string, userId: string, currentUser?: any) {
    const followUp = await this.followUpModel.findById(id);

    if (!followUp) {
      throw new NotFoundException('Follow-up not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner =
        followUp.assignedTo?.toString() === currentUser.userId ||
        followUp.createdBy?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to delete this follow-up',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const assignedToId = followUp.assignedTo?.toString();
        const createdById = followUp.createdBy?.toString();

        const isSubordinate = subordinateIds.some(
          (id) => id === assignedToId || id === createdById,
        );
        if (!isSubordinate) {
          throw new ForbiddenException(
            'You do not have access to delete this follow-up',
          );
        }
      }
    }

    await this.followUpModel.findByIdAndDelete(id);

    await this.activitiesService.log({
      type: ActivityType.FOLLOW_UP_DELETED,
      userId: new Types.ObjectId(userId),
      entityId: followUp._id,
      entityType: 'FollowUp',
      metadata: { title: followUp.title },
    });

    return {
      success: true,
      message: 'Follow-up deleted successfully',
    };
  }

  // Get follow-ups for a specific entity
  async findByEntity(entityType: string, entityId: string, currentUser?: any) {
    return this.findAll({ entityType, entityId, limit: 100 }, currentUser);
  }

  private async assertEntityAvailable(entityType: string, entityId: string) {
    const models: Record<string, Model<any>> = {
      LEAD: this.leadModel,
      CUSTOMER: this.customerModel,
      DEAL: this.dealModel,
      CONTACT: this.contactModel,
      TASK: this.taskModel,
    };
    const normalizedType = entityType?.toUpperCase();
    if (!Types.ObjectId.isValid(entityId) || !models[normalizedType])
      throw new BadRequestException('Follow-up target is invalid');
    if (
      !(await models[normalizedType].exists({
        _id: new Types.ObjectId(entityId),
      }))
    )
      throw new NotFoundException(
        'Follow-up target is unavailable in this company',
      );
  }
}
