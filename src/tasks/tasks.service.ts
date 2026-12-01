import { hasCompanyRecordAccess } from '../common/security/record-access';
import { NotificationsService } from '../notifications/notifications.service';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { Task, TaskDocument, TaskStatus } from './schemas/task.schema';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { UsersService } from '../users/users.service';
import { ActivitiesService } from '../activities/activities.service';
import { ActivityType } from 'src/activities/schemas/activity.schema';
import { Lead } from '../leads/schemas/lead.schema';
import { Customer } from '../customers/schemas/customer.schema';
import { Deal } from '../deals/schemas/deal.schema';
import { AuditLogsService } from '../audit-logs/audit-logs.service';

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);
  constructor(
    private readonly notifications: NotificationsService,
    @InjectModel(Task.name)
    private taskModel: Model<TaskDocument>,
    @InjectModel(Lead.name) private leadModel: Model<Lead>,
    @InjectModel(Customer.name) private customerModel: Model<Customer>,
    @InjectModel(Deal.name) private dealModel: Model<Deal>,
    private usersService: UsersService,
    private activitiesService: ActivitiesService,
    private businessAudit: AuditLogsService,
  ) {}

  async create(
    data: CreateTaskDto & { officeId?: Types.ObjectId },
    currentUser: any,
    requireAssignmentNotification = false,
    participatesInTransaction = false,
  ) {
    const createTask = async (session?: ClientSession) => {
      await this.usersService.assertActiveTenantMember(
        data.assignedTo || currentUser.userId,
        currentUser.tenantId,
      );
      await this.assertRelatedRecords(data);
      const task = await this.taskModel
        .create(
          [
            {
              ...data,
              assignedTo: new Types.ObjectId(
                data.assignedTo || currentUser.userId,
              ),
              createdBy: new Types.ObjectId(currentUser.userId),
              leadId: data.leadId ? new Types.ObjectId(data.leadId) : undefined,
              customerId: data.customerId
                ? new Types.ObjectId(data.customerId)
                : undefined,
              dealId: data.dealId ? new Types.ObjectId(data.dealId) : undefined,
              dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
              reminderAt: data.reminderAt
                ? new Date(data.reminderAt)
                : undefined,
            },
          ],
          session ? { session } : {},
        )
        .then((items) => items[0]);

      await this.activitiesService.log({
        type: ActivityType.TASK_CREATED,
        userId: new Types.ObjectId(currentUser.userId),
        entityId: task._id,
        entityType: 'Task',
        metadata: { title: task.title },
      });
      await this.businessAudit.create(
        {
          userId: new Types.ObjectId(currentUser.userId),
          action: 'CREATE',
          module: 'TASKS',
          entityId: task._id,
          entityType: 'Task',
          metadata: {
            changedFields: [
              'assignedTo',
              'leadId',
              'customerId',
              'dealId',
              'status',
              'priority',
              'type',
              'dueDate',
              'reminderAt',
            ],
            valuesRedacted: true,
            accountId: currentUser.accountId,
          },
          after: {
            assignedTo: task.assignedTo,
            createdBy: task.createdBy,
            leadId: task.leadId,
            customerId: task.customerId,
            dealId: task.dealId,
            status: task.status,
            priority: task.priority,
            type: task.type,
            dueDate: task.dueDate,
            reminderAt: task.reminderAt,
          },
        },
        session,
      );
      await this.notifyAssignment(
        String(task._id),
        String(task.assignedTo),
        currentUser.userId,
        requireAssignmentNotification,
      );
      return {
        success: true,
        message: 'Task created successfully',
        data: task,
      };
    };
    return participatesInTransaction
      ? createTask()
      : this.taskModel.db.transaction(createTask);
  }

  private async notifyAssignment(
    taskId: string,
    recipientId: string,
    actorId: string,
    required = false,
  ) {
    if (recipientId === actorId) return;
    try {
      await this.notifications.create({
        userId: recipientId,
        title: 'A task has been assigned to you',
        message: 'Open your assigned task to review the details.',
        redirectUrl: `/tasks/${taskId}`,
      });
    } catch (error) {
      if (required) throw error;
      this.logger.warn(
        JSON.stringify({ event: 'task_notification_failed', taskId }),
      );
    }
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 10,
      assignedTo,
      status,
      priority,
      leadId,
      customerId,
      dealId,
      search,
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

    if (assignedTo) filter.assignedTo = new Types.ObjectId(assignedTo);
    if (status) filter.status = status;
    if (priority) filter.priority = priority;
    if (leadId) filter.leadId = new Types.ObjectId(leadId);
    if (customerId) filter.customerId = new Types.ObjectId(customerId);
    if (dealId) filter.dealId = new Types.ObjectId(dealId);

    if (search) {
      const searchFilter = {
        $or: [
          { title: { $regex: literalSearch(search), $options: 'i' } },
          { description: { $regex: literalSearch(search), $options: 'i' } },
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
      this.taskModel
        .find(filter)
        .populate('assignedTo', 'firstName lastName email')
        .populate('createdBy', 'firstName lastName email')
        .populate('leadId', 'name email status')
        .populate('customerId', 'name email company')
        .populate('dealId', 'title dealNumber stage')
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.taskModel.countDocuments(filter),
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
    const task = await this.taskModel
      .findById(id)
      .populate('assignedTo', 'firstName lastName email')
      .populate('createdBy', 'firstName lastName email')
      .populate('leadId', 'name email status')
      .populate('customerId', 'name email company')
      .populate('dealId', 'title dealNumber stage')
      .exec();

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner =
        task.assignedTo?._id?.toString() === currentUser.userId ||
        task.createdBy?._id?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException('You do not have access to this task');
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const assignedToId = task.assignedTo?._id?.toString();
        const createdById = task.createdBy?._id?.toString();

        const isSubordinate = subordinateIds.some(
          (id) => id === assignedToId || id === createdById,
        );
        if (!isSubordinate) {
          throw new ForbiddenException('You do not have access to this task');
        }
      }
    }

    return {
      success: true,
      data: task,
    };
  }

  async update(
    id: string,
    data: UpdateTaskDto,
    userId: string,
    currentUser?: any,
    participatesInTransaction = false,
  ) {
    return this.businessAudit.mutate(
      this.taskModel,
      id,
      userId,
      'TASKS',
      'Task',
      'UPDATE',
      () => this.updateRecord(id, data, userId, currentUser),
      participatesInTransaction,
    );
  }

  private async updateRecord(
    id: string,
    data: UpdateTaskDto,
    userId: string,
    currentUser?: any,
  ) {
    const previous: any = (await this.findOne(id, currentUser)).data;

    if (data.assignedTo)
      await this.usersService.assertActiveTenantMember(
        data.assignedTo,
        currentUser?.tenantId,
      );
    await this.assertRelatedRecords(data);

    const updateData: any = { ...data, updatedAt: new Date() };
    if (data.assignedTo)
      updateData.assignedTo = new Types.ObjectId(data.assignedTo);
    if (data.leadId) updateData.leadId = new Types.ObjectId(data.leadId);
    if (data.customerId)
      updateData.customerId = new Types.ObjectId(data.customerId);
    if (data.dealId) updateData.dealId = new Types.ObjectId(data.dealId);
    if (data.dueDate) updateData.dueDate = new Date(data.dueDate);
    if (data.reminderAt !== undefined)
      updateData.reminderAt = data.reminderAt
        ? new Date(data.reminderAt)
        : null;
    if (
      data.reminderAt !== undefined ||
      (data.assignedTo &&
        data.assignedTo !==
          String(previous.assignedTo?._id || previous.assignedTo))
    ) {
      updateData.reminderSentAt = null;
      updateData.reminderRetryAt = null;
      updateData.reminderLastError = null;
      updateData.reminderAttempts = 0;
    }

    const task = await this.taskModel
      .findByIdAndUpdate(id, updateData, { returnDocument: 'after' })
      .populate('assignedTo', 'firstName lastName email');

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    await this.activitiesService.log({
      type: ActivityType.TASK_UPDATED,
      userId: new Types.ObjectId(userId),
      entityId: task._id,
      entityType: 'Task',
      metadata: { title: task.title },
    });

    if (
      data.assignedTo &&
      data.assignedTo !==
        String(previous.assignedTo?._id || previous.assignedTo)
    )
      await this.notifyAssignment(id, data.assignedTo, userId);
    return {
      success: true,
      message: 'Task updated successfully',
      data: task,
    };
  }

  async updateStatus(
    id: string,
    status: TaskStatus,
    userId: string,
    currentUser?: any,
    participatesInTransaction = false,
  ) {
    return this.businessAudit.mutate(
      this.taskModel,
      id,
      userId,
      'TASKS',
      'Task',
      'UPDATE',
      () => this.updateStatusRecord(id, status, userId, currentUser),
      participatesInTransaction,
    );
  }

  private async updateStatusRecord(
    id: string,
    status: TaskStatus,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    await this.findOne(id, currentUser);

    const updateData: any = { status, updatedAt: new Date() };

    if (status === TaskStatus.DONE) {
      updateData.completedAt = new Date();
    } else updateData.$unset = { completedAt: 1 };

    const task = await this.taskModel.findByIdAndUpdate(id, updateData, {
      returnDocument: 'after',
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    await this.activitiesService.log({
      type: ActivityType.TASK_COMPLETED,
      userId: new Types.ObjectId(userId),
      entityId: task._id,
      entityType: 'Task',
      metadata: { status, title: task.title },
    });

    return {
      success: true,
      message: `Task status updated to ${status}`,
      data: task,
    };
  }

  private async assertRelatedRecords(data: Partial<CreateTaskDto>) {
    const references: Array<[string | undefined, Model<any>, string]> = [
      [data.leadId, this.leadModel, 'Lead'],
      [data.customerId, this.customerModel, 'Customer'],
      [data.dealId, this.dealModel, 'Deal'],
    ];
    for (const [id, model, label] of references) {
      if (id && !(await model.exists({ _id: new Types.ObjectId(id) })))
        throw new NotFoundException(`${label} is unavailable in this company`);
    }
  }

  async delete(id: string, userId: string, currentUser?: any) {
    return this.businessAudit.mutate(
      this.taskModel,
      id,
      userId,
      'TASKS',
      'Task',
      'DELETE',
      () => this.deleteRecord(id, userId, currentUser),
    );
  }

  private async deleteRecord(id: string, userId: string, currentUser?: any) {
    const task = await this.taskModel.findById(id);

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner =
        task.assignedTo?.toString() === currentUser.userId ||
        task.createdBy?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to delete this task',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const assignedToId = task.assignedTo?.toString();
        const createdById = task.createdBy?.toString();

        const isSubordinate = subordinateIds.some(
          (id) => id === assignedToId || id === createdById,
        );
        if (!isSubordinate) {
          throw new ForbiddenException(
            'You do not have access to delete this task',
          );
        }
      }
    }

    await this.taskModel.findByIdAndDelete(id);

    await this.activitiesService.log({
      type: ActivityType.TASK_DELETED,
      userId: new Types.ObjectId(userId),
      entityId: task._id,
      entityType: 'Task',
      metadata: { title: task.title },
    });

    return {
      success: true,
      message: 'Task deleted successfully',
    };
  }
}
