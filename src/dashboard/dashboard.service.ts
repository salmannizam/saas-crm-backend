import { hasCompanyRecordAccess } from '../common/security/record-access';
import { SettingsService } from '../settings/settings.service';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Lead, LeadStatus } from '../leads/schemas/lead.schema';
import { Deal } from '../deals/schemas/deal.schema';
import { Activity } from '../activities/schemas/activity.schema';
import { Task, TaskStatus } from '../tasks/schemas/task.schema';
import { Customer } from '../customers/schemas/customer.schema';
import { UsersService } from '../users/users.service';
import { WorkspaceCustomizationService } from '../customization/workspace-customization';

@Injectable()
export class DashboardService {
  constructor(
    private readonly settings: SettingsService,
    @InjectModel(Lead.name) private leadModel: Model<Lead>,
    @InjectModel(Deal.name) private dealModel: Model<Deal>,
    @InjectModel(Activity.name) private activityModel: Model<Activity>,
    @InjectModel(Task.name) private taskModel: Model<Task>,
    @InjectModel(Customer.name) private customerModel: Model<Customer>,
    private usersService: UsersService,
    private customization: WorkspaceCustomizationService,
  ) {}

  private async buildHierarchyFilter(
    currentUser: any,
    fieldName: string = 'assignedTo',
  ) {
    if (hasCompanyRecordAccess(currentUser)) {
      return {}; // Company record access; tenant and office filters still apply
    }

    if (currentUser?.canViewHierarchy) {
      const subordinateIds = await this.usersService.getSubordinateIds(
        currentUser.userId,
      );
      const allowedIds = [currentUser.userId, ...subordinateIds];
      return {
        $or: [
          {
            [fieldName]: {
              $in: allowedIds.map((id: string) => new Types.ObjectId(id)),
            },
          },
          {
            createdBy: {
              $in: allowedIds.map((id: string) => new Types.ObjectId(id)),
            },
          },
        ],
      };
    }

    // Regular user — only own data
    return {
      $or: [
        { [fieldName]: new Types.ObjectId(currentUser.userId) },
        { createdBy: new Types.ObjectId(currentUser.userId) },
      ],
    };
  }

  async getStats(currentUser: any) {
    const leadFilter = await this.buildHierarchyFilter(
      currentUser,
      'assignedTo',
    );
    const customerFilter = await this.buildHierarchyFilter(
      currentUser,
      'ownerId',
    );
    const dealFilter = await this.buildHierarchyFilter(currentUser, 'ownerId');
    const taskFilter = await this.buildHierarchyFilter(
      currentUser,
      'assignedTo',
    );

    const [totalLeads, totalCustomers, totalDeals, totalTasks] =
      await Promise.all([
        this.leadModel.countDocuments(leadFilter),
        this.customerModel.countDocuments(customerFilter),
        this.dealModel.countDocuments(dealFilter),
        this.taskModel.countDocuments(taskFilter),
      ]);

    return {
      success: true,
      data: {
        totalLeads,
        totalCustomers,
        totalDeals,
        totalTasks,
      },
    };
  }

  async getOverview(currentUser: any) {
    const customization = await this.customization.get();
    const wonStages = customization.dealStages
      .filter((s) => s.outcome === 'won')
      .map((s) => s.key);
    const lostStages = customization.dealStages
      .filter((s) => s.outcome === 'lost')
      .map((s) => s.key);
    const leadFilter = await this.buildHierarchyFilter(
      currentUser,
      'assignedTo',
    );
    const currency = (await this.settings.getSettings()).data.currency;
    const dealFilter = {
      ...(await this.buildHierarchyFilter(currentUser, 'ownerId')),
      currency,
    };
    const activityFilter = hasCompanyRecordAccess(currentUser)
      ? {}
      : currentUser?.canViewHierarchy
        ? {
            userId: {
              $in: [
                currentUser.userId,
                ...(await this.usersService.getSubordinateIds(
                  currentUser.userId,
                )),
              ].map((id: string) => new Types.ObjectId(id)),
            },
          }
        : {
            userId: new Types.ObjectId(currentUser.userId),
          };

    const [
      totalLeads,
      newLeads,
      wonDeals,
      lostDeals,
      totalRevenue,
      recentActivities,
      pendingTasks,
    ] = await Promise.all([
      this.leadModel.countDocuments(leadFilter),
      this.leadModel.countDocuments({ ...leadFilter, status: LeadStatus.NEW }),
      this.dealModel.countDocuments({
        ...dealFilter,
        stage: { $in: wonStages },
      }),
      this.dealModel.countDocuments({
        ...dealFilter,
        stage: { $in: lostStages },
      }),
      this.dealModel.aggregate([
        { $match: { ...dealFilter, stage: { $in: wonStages } } },
        { $group: { _id: null, revenue: { $sum: '$value' } } },
      ]),
      this.activityModel
        .find(activityFilter)
        .sort({ createdAt: -1 })
        .limit(10)
        .populate('userId', 'firstName lastName email')
        .exec(),
      this.taskModel.countDocuments({
        ...(await this.buildHierarchyFilter(currentUser, 'assignedTo')),
        status: { $in: [TaskStatus.OPEN, TaskStatus.IN_PROGRESS] },
      }),
    ]);

    return {
      success: true,
      data: {
        totalLeads,
        newLeads,
        wonDeals,
        lostDeals,
        currency,
        totalRevenue: totalRevenue[0]?.revenue || 0,
        pendingTasks,
        recentActivities,
      },
    };
  }

  async getPipeline(currentUser: any) {
    const stages = (await this.customization.get()).dealStages;
    const currency = (await this.settings.getSettings()).data.currency;
    const dealFilter = {
      ...(await this.buildHierarchyFilter(currentUser, 'ownerId')),
      currency,
    };

    const pipeline = await this.dealModel.aggregate([
      { $match: dealFilter },
      {
        $group: {
          _id: '$stage',
          count: { $sum: 1 },
          totalValue: { $sum: '$value' },
          deals: {
            $push: {
              _id: '$_id',
              title: '$title',
              value: '$value',
              probability: '$probability',
              expectedCloseDate: '$expectedCloseDate',
            },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    // Ensure all stages are represented
    const result = stages.map(({ key: stage, label, outcome }) => {
      const found = pipeline.find((p) => p._id === stage);
      return {
        stage,
        label,
        outcome,
        count: found?.count || 0,
        totalValue: found?.totalValue || 0,
        deals: found?.deals || [],
      };
    });

    return {
      success: true,
      data: result,
    };
  }

  async getRecentActivity(currentUser: any, limit: number = 10) {
    const filter = hasCompanyRecordAccess(currentUser)
      ? {}
      : currentUser?.canViewHierarchy
        ? {
            userId: {
              $in: [
                currentUser.userId,
                ...(await this.usersService.getSubordinateIds(
                  currentUser.userId,
                )),
              ].map((id: string) => new Types.ObjectId(id)),
            },
          }
        : {
            userId: new Types.ObjectId(currentUser.userId),
          };

    const activities = await this.activityModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('userId', 'firstName lastName email')
      .exec();

    return {
      success: true,
      data: activities,
    };
  }

  async getUpcomingTasks(currentUser: any, days: number = 7) {
    const taskFilter = await this.buildHierarchyFilter(
      currentUser,
      'assignedTo',
    );
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + days);

    const tasks = await this.taskModel
      .find({
        ...taskFilter,
        dueDate: { $lte: dueDate, $gte: new Date() },
        status: { $in: [TaskStatus.OPEN, TaskStatus.IN_PROGRESS] },
      })
      .populate('assignedTo', 'firstName lastName email')
      .populate('leadId', 'name')
      .populate('customerId', 'name')
      .populate('dealId', 'title')
      .sort({ dueDate: 1 })
      .limit(20)
      .exec();

    return {
      success: true,
      data: tasks,
    };
  }
}
