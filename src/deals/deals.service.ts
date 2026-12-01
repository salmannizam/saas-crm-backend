import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { hasCompanyRecordAccess } from '../common/security/record-access';
import { SettingsService } from '../settings/settings.service';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Deal, DealDocument } from './schemas/deal.schema';
import { CreateDealDto } from './dto/create-deal.dto';
import { UpdateDealDto } from './dto/update-deal.dto';
import { UsersService } from '../users/users.service';
import { ActivitiesService } from '../activities/activities.service';
import { ActivityType } from 'src/activities/schemas/activity.schema';
import { WorkspaceCustomizationService } from '../customization/workspace-customization';
import { CustomersService } from '../customers/customers.service';

@Injectable()
export class DealsService {
  constructor(
    private readonly settings: SettingsService,
    @InjectModel(Deal.name)
    private dealModel: Model<DealDocument>,
    private usersService: UsersService,
    private activitiesService: ActivitiesService,
    private customization: WorkspaceCustomizationService,
    private customersService: CustomersService,
    private readonly businessAudit: AuditLogsService,
  ) {}

  async update(
    id: string,
    data: UpdateDealDto,
    userId: string,
    currentUser?: any,
  ) {
    return this.businessAudit.mutate(
      this.dealModel,
      id,
      userId,
      'DEALS',
      'Deal',
      'UPDATE',
      () => this.updateRecord(id, data, userId, currentUser),
    );
  }

  async updateStage(
    id: string,
    stage: string,
    userId: string,
    currentUser?: any,
  ) {
    return this.businessAudit.mutate(
      this.dealModel,
      id,
      userId,
      'DEALS',
      'Deal',
      'UPDATE',
      () => this.updateStageRecord(id, stage, userId, currentUser),
    );
  }

  async delete(id: string, userId: string, currentUser?: any) {
    return this.businessAudit.mutate(
      this.dealModel,
      id,
      userId,
      'DEALS',
      'Deal',
      'DELETE',
      () => this.deleteRecord(id, userId, currentUser),
    );
  }

  async exportCsv(currentUser: any, query: any = {}) {
    const result = await this.findAll(
      { ...query, page: 1, limit: 5000 },
      currentUser,
    );
    return this.customization.toCsv('deals', result.data.items);
  }

  private async generateDealNumber(): Promise<string> {
    const date = new Date();
    const prefix = `DEAL-${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`;

    // Find last deal number with this prefix
    const lastDeal = await this.dealModel
      .findOne({ dealNumber: { $regex: `^${prefix}` } })
      .sort({ dealNumber: -1 })
      .exec();

    let sequence = 1;
    if (lastDeal) {
      const lastNumber = lastDeal.dealNumber;
      const lastSequence = parseInt(lastNumber.split('-')[2], 10);
      sequence = lastSequence + 1;
    }

    return `${prefix}-${String(sequence).padStart(4, '0')}`;
  }

  async create(data: CreateDealDto, currentUser: any) {
    await this.customersService.findOne(data.customerId, currentUser);
    await this.usersService.assertActiveTenantMember(
      data.ownerId || currentUser.userId,
      currentUser.tenantId,
    );
    const config = await this.customization.get();
    const stage = data.stage || 'NEW';
    if (!config.dealStages.some((item) => item.key === stage))
      throw new NotFoundException('Invalid deal stage');
    const customFields = await this.customization.validateValues(
      'deals',
      data.customFields,
      {},
      true,
    );
    let deal: DealDocument | undefined;
    let dealNumber = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      dealNumber = await this.generateDealNumber();
      try {
        deal = await this.dealModel.create({
          ...data,
          stage,
          customFields,
          currency:
            data.currency || (await this.settings.getSettings()).data.currency,
          customerId: new Types.ObjectId(data.customerId),
          ownerId: new Types.ObjectId(data.ownerId || currentUser.userId),
          createdBy: new Types.ObjectId(currentUser.userId),
          sourceLeadId: data.sourceLeadId
            ? new Types.ObjectId(data.sourceLeadId)
            : undefined,
          dealNumber,
        });
        break;
      } catch (error: any) {
        if (error?.code !== 11000 || attempt === 2)
          throw new ConflictException(
            'Could not reserve a unique deal number. Retry the save.',
          );
      }
    }
    if (!deal)
      throw new ConflictException(
        'Could not reserve a unique deal number. Retry the save.',
      );

    await this.activitiesService.log({
      type: ActivityType.DEAL_CREATED,
      userId: new Types.ObjectId(currentUser.userId),
      entityId: deal._id,
      entityType: 'Deal',
      metadata: { dealNumber: deal.dealNumber, title: deal.title },
    });

    return {
      success: true,
      message: 'Deal created successfully',
      data: deal,
    };
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 10,
      stage,
      ownerId,
      customerId,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;
    const sortField = [
      'title',
      'stage',
      'value',
      'probability',
      'ownerId',
      'createdAt',
      'updatedAt',
    ].includes(sortBy)
      ? sortBy
      : 'createdAt';
    const customization = await this.customization.get();
    if (stage && !customization.dealStages.some((item) => item.key === stage))
      throw new NotFoundException('Invalid deal stage');

    const filter: any = {};
    Object.assign(
      filter,
      this.customization.customFieldFilters(customization, 'deals', query),
    );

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
          ownerId: {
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
        { ownerId: new Types.ObjectId(currentUser.userId) },
        { createdBy: new Types.ObjectId(currentUser.userId) },
      ];
    }

    if (stage) filter.stage = stage;
    if (ownerId) filter.ownerId = new Types.ObjectId(ownerId);
    if (customerId) filter.customerId = new Types.ObjectId(customerId);

    if (search) {
      const searchFilter: any = {
        $or: [
          { title: { $regex: literalSearch(search), $options: 'i' } },
          { dealNumber: { $regex: literalSearch(search), $options: 'i' } },
        ],
      };
      searchFilter.$or.push(
        ...this.customization.searchClauses(customization, 'deals', search),
      );

      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, searchFilter];
        delete filter.$or;
      } else {
        filter.$or = searchFilter.$or;
      }
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.dealModel
        .find(filter)
        .populate('customerId', 'name email company')
        .populate('ownerId', 'firstName lastName email')
        .populate('createdBy', 'firstName lastName email')
        .populate('sourceLeadId', 'name email status')
        .sort({ [sortField]: sortOrder === 'asc' ? 1 : -1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.dealModel.countDocuments(filter),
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
    const deal = await this.dealModel
      .findById(id)
      .populate('customerId', 'name email company')
      .populate('ownerId', 'firstName lastName email')
      .populate('createdBy', 'firstName lastName email')
      .populate('sourceLeadId', 'name email status')
      .exec();

    if (!deal) {
      throw new NotFoundException('Deal not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner =
        deal.ownerId?._id?.toString() === currentUser.userId ||
        deal.createdBy?._id?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException('You do not have access to this deal');
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const ownerId = deal.ownerId?._id?.toString();
        const createdById = deal.createdBy?._id?.toString();

        const isSubordinate = subordinateIds.some(
          (id) => id === ownerId || id === createdById,
        );
        if (!isSubordinate) {
          throw new ForbiddenException('You do not have access to this deal');
        }
      }
    }

    return {
      success: true,
      data: deal,
    };
  }

  private async updateRecord(
    id: string,
    data: UpdateDealDto,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    const previous = (await this.findOne(id, currentUser)).data;
    const config = await this.customization.get();
    if (
      data.stage &&
      !config.dealStages.some((item) => item.key === data.stage)
    )
      throw new NotFoundException('Invalid deal stage');

    const updateData: any = { ...data };
    if (data.customFields !== undefined)
      updateData.customFields = await this.customization.validateValues(
        'deals',
        data.customFields,
        previous.customFields || {},
      );
    if (data.customerId) {
      await this.customersService.findOne(data.customerId, currentUser);
      updateData.customerId = new Types.ObjectId(data.customerId);
    }
    if (data.ownerId) {
      await this.usersService.assertActiveTenantMember(
        data.ownerId,
        currentUser.tenantId,
      );
      updateData.ownerId = new Types.ObjectId(data.ownerId);
    }
    if (data.sourceLeadId)
      updateData.sourceLeadId = new Types.ObjectId(data.sourceLeadId);

    const deal = await this.dealModel
      .findByIdAndUpdate(
        id,
        { ...updateData, updatedAt: new Date() },
        { returnDocument: 'after' },
      )
      .populate('customerId', 'name email company')
      .populate('ownerId', 'firstName lastName email');

    if (!deal) {
      throw new NotFoundException('Deal not found');
    }

    await this.activitiesService.log({
      type: ActivityType.DEAL_UPDATED,
      userId: new Types.ObjectId(userId),
      entityId: deal._id,
      entityType: 'Deal',
      metadata: { dealNumber: deal.dealNumber, title: deal.title },
    });

    return {
      success: true,
      message: 'Deal updated successfully',
      data: deal,
    };
  }

  private async updateStageRecord(
    id: string,
    stage: string,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    await this.findOne(id, currentUser);
    const status = (await this.customization.get()).dealStages.find(
      (item) => item.key === stage,
    );
    if (!status) throw new NotFoundException('Invalid deal stage');

    const updateData: any = { stage, updatedAt: new Date() };

    if (status.outcome === 'won') {
      updateData.probability = 100;
    } else if (status.outcome === 'lost') {
      updateData.probability = 0;
    }

    const deal = await this.dealModel.findByIdAndUpdate(id, updateData, {
      returnDocument: 'after',
    });

    if (!deal) {
      throw new NotFoundException('Deal not found');
    }

    const activityType =
      status.outcome === 'won'
        ? 'DEAL_WON'
        : status.outcome === 'lost'
          ? 'DEAL_LOST'
          : 'DEAL_UPDATED';

    await this.activitiesService.log({
      type: ActivityType[activityType],
      userId: new Types.ObjectId(userId),
      entityId: deal._id,
      entityType: 'Deal',
      metadata: { stage, dealNumber: deal.dealNumber },
    });

    return {
      success: true,
      message: `Deal moved to ${stage}`,
      data: deal,
    };
  }

  private async deleteRecord(id: string, userId: string, currentUser?: any) {
    const deal = await this.dealModel.findById(id);

    if (!deal) {
      throw new NotFoundException('Deal not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner =
        deal.ownerId?.toString() === currentUser.userId ||
        deal.createdBy?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to delete this deal',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const ownerId = deal.ownerId?.toString();
        const createdById = deal.createdBy?.toString();

        const isSubordinate = subordinateIds.some(
          (id) => id === ownerId || id === createdById,
        );
        if (!isSubordinate) {
          throw new ForbiddenException(
            'You do not have access to delete this deal',
          );
        }
      }
    }

    await this.dealModel.findByIdAndDelete(id);

    await this.activitiesService.log({
      type: ActivityType.DEAL_DELETED,
      userId: new Types.ObjectId(userId),
      entityId: deal._id,
      entityType: 'Deal',
      metadata: { dealNumber: deal.dealNumber, title: deal.title },
    });

    return {
      success: true,
      message: 'Deal deleted successfully',
    };
  }
}
