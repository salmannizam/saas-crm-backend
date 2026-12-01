import { hasCompanyRecordAccess } from '../common/security/record-access';
import { dateTimeToUtc, localDateTime } from '../common/utils/zoned-date';
import { SettingsService } from '../settings/settings.service';
import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Lead } from '../leads/schemas/lead.schema';
import { Deal } from '../deals/schemas/deal.schema';
import { Customer } from '../customers/schemas/customer.schema';
import { Task } from '../tasks/schemas/task.schema';
import { UsersService } from '../users/users.service';
import { WorkspaceCustomizationService } from '../customization/workspace-customization';

@Injectable()
export class ReportsService {
  constructor(
    private readonly settings: SettingsService,
    @InjectModel(Lead.name) private leadModel: Model<Lead>,
    @InjectModel(Deal.name) private dealModel: Model<Deal>,
    @InjectModel(Customer.name) private customerModel: Model<Customer>,
    @InjectModel(Task.name) private taskModel: Model<Task>,
    private usersService: UsersService,
    private customization: WorkspaceCustomizationService,
  ) {}

  private async buildHierarchyFilter(
    currentUser: any,
    fieldName: string = 'assignedTo',
  ) {
    if (hasCompanyRecordAccess(currentUser)) {
      return {};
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

    return {
      $or: [
        { [fieldName]: new Types.ObjectId(currentUser.userId) },
        { createdBy: new Types.ObjectId(currentUser.userId) },
      ],
    };
  }

  private async getDateRange(
    range?: string,
  ): Promise<{ startDate?: Date; endDate: Date }> {
    const now = new Date();
    const { timezone } = (await this.settings.getSettings()).data;
    const local = new Date(localDateTime(now, timezone) + 'Z');
    const year = local.getUTCFullYear(),
      month = local.getUTCMonth(),
      day = local.getUTCDate();
    let wall: Date;
    switch (range) {
      case 'today':
        wall = new Date(Date.UTC(year, month, day));
        break;
      case 'week':
        wall = new Date(Date.UTC(year, month, day - 7));
        break;
      case 'month':
        wall = new Date(Date.UTC(year, month, 1));
        break;
      case 'quarter':
        wall = new Date(Date.UTC(year, Math.floor(month / 3) * 3, 1));
        break;
      case 'year':
        wall = new Date(Date.UTC(year, 0, 1));
        break;
      default:
        return { endDate: now };
    }
    return {
      startDate: new Date(
        dateTimeToUtc(wall.toISOString().slice(0, 19), timezone),
      ),
      endDate: now,
    };
  }

  async summary(currentUser: any, dateRange?: string) {
    const customization = await this.customization.get();
    const wonDealStages = customization.dealStages
      .filter((s) => s.outcome === 'won')
      .map((s) => s.key);
    const { startDate } = await this.getDateRange(dateRange);
    const dateFilter = startDate ? { createdAt: { $gte: startDate } } : {};

    const leadFilter = {
      ...(await this.buildHierarchyFilter(currentUser, 'assignedTo')),
      ...dateFilter,
    };
    const customerFilter = {
      ...(await this.buildHierarchyFilter(currentUser, 'ownerId')),
      ...dateFilter,
    };
    const currency = (await this.settings.getSettings()).data.currency;
    const dealFilter = {
      currency,
      ...(await this.buildHierarchyFilter(currentUser, 'ownerId')),
      ...dateFilter,
    };
    const taskFilter = {
      ...(await this.buildHierarchyFilter(currentUser, 'assignedTo')),
      ...dateFilter,
    };

    const [
      totalLeads,
      leadStatusBreakdown,
      totalCustomers,
      totalDeals,
      dealStatusBreakdown,
      totalTasks,
      taskStatusBreakdown,
      totalRevenue,
    ] = await Promise.all([
      this.leadModel.countDocuments(leadFilter),
      this.leadModel.aggregate([
        { $match: leadFilter },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      this.customerModel.countDocuments(customerFilter),
      this.dealModel.countDocuments(dealFilter),
      this.dealModel.aggregate([
        { $match: dealFilter },
        {
          $group: {
            _id: '$stage',
            count: { $sum: 1 },
            value: { $sum: '$value' },
          },
        },
      ]),
      this.taskModel.countDocuments(taskFilter),
      this.taskModel.aggregate([
        { $match: taskFilter },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      this.dealModel.aggregate([
        { $match: { ...dealFilter, stage: { $in: wonDealStages } } },
        { $group: { _id: null, total: { $sum: '$value' } } },
      ]),
    ]);

    return {
      success: true,
      data: {
        currency: (await this.settings.getSettings()).data.currency,
        dateRange: dateRange || 'all',
        leads: {
          total: totalLeads,
          statusBreakdown: Object.fromEntries(
            leadStatusBreakdown.map((s: any) => [s._id, s.count]),
          ),
          statuses: customization.leadStatuses,
        },
        customers: { total: totalCustomers },
        deals: {
          total: totalDeals,
          statusBreakdown: Object.fromEntries(
            dealStatusBreakdown.map((s: any) => [
              s._id,
              { count: s.count, value: s.value },
            ]),
          ),
          stages: customization.dealStages,
        },
        tasks: {
          total: totalTasks,
          statusBreakdown: Object.fromEntries(
            taskStatusBreakdown.map((s: any) => [s._id, s.count]),
          ),
        },
        revenue: totalRevenue[0]?.total || 0,
      },
    };
  }

  async leadSources(currentUser: any, dateRange?: string) {
    const { startDate } = await this.getDateRange(dateRange);
    const filter: any = await this.buildHierarchyFilter(
      currentUser,
      'assignedTo',
    );
    if (startDate) filter.createdAt = { $gte: startDate };

    const sources = await this.leadModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: { $ifNull: ['$source', 'Unknown'] },
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1 } },
    ]);

    return {
      success: true,
      data: {
        currency: (await this.settings.getSettings()).data.currency,
        dateRange: dateRange || 'all',
        sources: sources.map((s: any) => ({ name: s._id, count: s.count })),
      },
    };
  }

  async dealPipeline(currentUser: any, dateRange?: string) {
    const statuses = (await this.customization.get()).dealStages;
    const { startDate } = await this.getDateRange(dateRange);
    const currency = (await this.settings.getSettings()).data.currency;
    const filter: any = {
      ...(await this.buildHierarchyFilter(currentUser, 'ownerId')),
      currency,
    };
    if (startDate) filter.createdAt = { $gte: startDate };

    const pipeline = await this.dealModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: '$stage',
          count: { $sum: 1 },
          totalValue: { $sum: '$value' },
          avgValue: { $avg: '$value' },
          deals: {
            $push: {
              title: '$title',
              value: '$value',
              probability: '$probability',
            },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    // Ensure all stages are represented
    const result = statuses.map(({ key: stage, label, outcome }) => {
      const found = pipeline.find((p: any) => p._id === stage);
      return {
        stage,
        label,
        outcome,
        count: found?.count || 0,
        totalValue: found?.totalValue || 0,
        avgValue: found?.avgValue || 0,
        deals: found?.deals || [],
      };
    });

    return {
      success: true,
      data: {
        currency: (await this.settings.getSettings()).data.currency,
        dateRange: dateRange || 'all',
        pipeline: result,
      },
    };
  }

  async conversionReport(currentUser: any, dateRange?: string) {
    const customization = await this.customization.get();
    const wonLeadStatuses = customization.leadStatuses
      .filter((s) => s.outcome === 'won')
      .map((s) => s.key);
    const wonDealStages = customization.dealStages
      .filter((s) => s.outcome === 'won')
      .map((s) => s.key);
    const { startDate } = await this.getDateRange(dateRange);
    const leadFilter: any = await this.buildHierarchyFilter(
      currentUser,
      'assignedTo',
    );
    const currency = (await this.settings.getSettings()).data.currency;
    const dealFilter: any = {
      ...(await this.buildHierarchyFilter(currentUser, 'ownerId')),
      currency,
    };
    if (startDate) {
      leadFilter.createdAt = { $gte: startDate };
      dealFilter.createdAt = { $gte: startDate };
    }

    const [totalLeads, convertedLeads, totalDeals, wonDeals] =
      await Promise.all([
        this.leadModel.countDocuments(leadFilter),
        this.leadModel.countDocuments({
          ...leadFilter,
          status: { $in: wonLeadStatuses },
        }),
        this.dealModel.countDocuments(dealFilter),
        this.dealModel.countDocuments({
          ...dealFilter,
          stage: { $in: wonDealStages },
        }),
      ]);

    const leadConversionRate =
      totalLeads > 0 ? ((convertedLeads / totalLeads) * 100).toFixed(2) : 0;
    const dealWinRate =
      totalDeals > 0 ? ((wonDeals / totalDeals) * 100).toFixed(2) : 0;

    return {
      success: true,
      data: {
        currency: (await this.settings.getSettings()).data.currency,
        dateRange: dateRange || 'all',
        leads: {
          total: totalLeads,
          converted: convertedLeads,
          conversionRate: `${leadConversionRate}%`,
        },
        deals: { total: totalDeals, won: wonDeals, winRate: `${dealWinRate}%` },
      },
    };
  }

  async revenueReport(currentUser: any, dateRange?: string) {
    const wonDealStages = (await this.customization.get()).dealStages
      .filter((s) => s.outcome === 'won')
      .map((s) => s.key);
    const { startDate } = await this.getDateRange(dateRange);
    const currency = (await this.settings.getSettings()).data.currency;
    const filter: any = {
      ...(await this.buildHierarchyFilter(currentUser, 'ownerId')),
      currency,
    };
    filter.stage = { $in: wonDealStages };
    if (startDate) filter.createdAt = { $gte: startDate };

    const revenue = await this.dealModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: {
            year: {
              $year: {
                date: '$createdAt',
                timezone: (await this.settings.getSettings()).data.timezone,
              },
            },
            month: {
              $month: {
                date: '$createdAt',
                timezone: (await this.settings.getSettings()).data.timezone,
              },
            },
          },
          total: { $sum: '$value' },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.year': -1, '_id.month': -1 } },
    ]);

    return {
      success: true,
      data: {
        currency: (await this.settings.getSettings()).data.currency,
        dateRange: dateRange || 'all',
        revenue: revenue.map((r: any) => ({
          period: `${r._id.year}-${String(r._id.month).padStart(2, '0')}`,
          total: r.total,
          deals: r.count,
        })),
      },
    };
  }

  async userPerformance(currentUser: any, dateRange?: string) {
    const customization = await this.customization.get();
    const wonLeadStatuses = customization.leadStatuses
      .filter((s) => s.outcome === 'won')
      .map((s) => s.key);
    const wonDealStages = customization.dealStages
      .filter((s) => s.outcome === 'won')
      .map((s) => s.key);
    if (
      !currentUser?.canViewHierarchy &&
      !hasCompanyRecordAccess(currentUser)
    ) {
      throw new ForbiddenException(
        'You do not have access to view team performance',
      );
    }

    const { startDate } = await this.getDateRange(dateRange);
    const filter: any = {};
    if (startDate) filter.createdAt = { $gte: startDate };

    // Get subordinate IDs
    const subordinateIds = hasCompanyRecordAccess(currentUser)
      ? []
      : await this.usersService.getSubordinateIds(currentUser.userId);

    const userIds = hasCompanyRecordAccess(currentUser)
      ? []
      : [currentUser.userId, ...subordinateIds].map(
          (id: string) => new Types.ObjectId(id),
        );

    const leadMatch =
      userIds.length > 0 ? { assignedTo: { $in: userIds }, ...filter } : filter;
    const currency = (await this.settings.getSettings()).data.currency;
    const dealMatch = {
      ...filter,
      currency,
      ...(userIds.length ? { ownerId: { $in: userIds } } : {}),
    };

    const [leadPerformance, dealPerformance] = await Promise.all([
      this.leadModel.aggregate([
        { $match: leadMatch },
        {
          $group: {
            _id: '$assignedTo',
            count: { $sum: 1 },
            won: {
              $sum: { $cond: [{ $in: ['$status', wonLeadStatuses] }, 1, 0] },
            },
          },
        },
        {
          $lookup: {
            from: 'users',
            localField: '_id',
            foreignField: '_id',
            as: 'user',
          },
        },
        { $unwind: '$user' },
        {
          $project: {
            name: {
              $concat: [
                '$user.firstName',
                ' ',
                { $ifNull: ['$user.lastName', ''] },
              ],
            },
            leads: '$count',
            converted: '$won',
          },
        },
      ]),
      this.dealModel.aggregate([
        { $match: dealMatch },
        {
          $group: {
            _id: '$ownerId',
            count: { $sum: 1 },
            won: {
              $sum: { $cond: [{ $in: ['$stage', wonDealStages] }, 1, 0] },
            },
            revenue: {
              $sum: {
                $cond: [{ $in: ['$stage', wonDealStages] }, '$value', 0],
              },
            },
          },
        },
        {
          $lookup: {
            from: 'users',
            localField: '_id',
            foreignField: '_id',
            as: 'user',
          },
        },
        { $unwind: '$user' },
        {
          $project: {
            name: {
              $concat: [
                '$user.firstName',
                ' ',
                { $ifNull: ['$user.lastName', ''] },
              ],
            },
            deals: '$count',
            won: '$won',
            revenue: '$revenue',
          },
        },
      ]),
    ]);

    return {
      success: true,
      data: {
        currency: (await this.settings.getSettings()).data.currency,
        dateRange: dateRange || 'all',
        leadPerformance,
        dealPerformance,
      },
    };
  }
}
