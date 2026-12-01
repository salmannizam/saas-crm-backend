import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { hasCompanyRecordAccess } from '../common/security/record-access';
import { requireContactDetails } from '../common/security/contact-details';
import {
  getTenantContext,
  runWithTenant,
} from '../common/tenancy/tenant-context';
import { literalSearch } from '../common/security/query-safety.pipe';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Lead, LeadDocument, LeadStatus } from './schemas/lead.schema';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { ActivitiesService } from 'src/activities/activities.service';
import { CustomersService } from 'src/customers/customers.service';
import { UsersService } from 'src/users/users.service';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { ActivityType } from 'src/activities/schemas/activity.schema';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { WorkspaceCustomizationService } from '../customization/workspace-customization';
import { Customer } from '../customers/schemas/customer.schema';
import { Deal } from '../deals/schemas/deal.schema';
import { Task } from '../tasks/schemas/task.schema';
import { FollowUp } from '../follow-ups/schemas/follow-up.schema';
import { Activity } from '../activities/schemas/activity.schema';
import { Note } from '../notes/schemas/note.schema';
import { Comment } from '../comments/schemas/comment.schema';
import { File } from '../files/schemas/file.schema';

@Injectable()
export class LeadsService {
  constructor(
    @InjectModel(Lead.name)
    private leadModel: Model<LeadDocument>,
    private activitiesService: ActivitiesService,
    private customersService: CustomersService,
    private usersService: UsersService,
    private subscriptionsService: SubscriptionsService,
    private customization: WorkspaceCustomizationService,
    private readonly businessAudit: AuditLogsService,
    @InjectModel(Customer.name) private customerModel: Model<any>,
    @InjectModel(Deal.name) private dealModel: Model<any>,
    @InjectModel(Task.name) private taskModel: Model<any>,
    @InjectModel(FollowUp.name) private followUpModel: Model<any>,
    @InjectModel(Activity.name) private activityModel: Model<any>,
    @InjectModel(Note.name) private noteModel: Model<any>,
    @InjectModel(Comment.name) private commentModel: Model<any>,
    @InjectModel(File.name) private fileModel: Model<any>,
  ) {}

  async findDuplicates(currentUser: any) {
    const result = await this.findAll({ page: 1, limit: 5000 }, currentUser);
    const groups = new Map<string, any>();
    for (const item of result.data.items) {
      if (item.isActive === false || item.mergedIntoLeadId) continue;
      for (const [type, raw] of [
        ['email', item.email],
        ['phone', item.phone],
      ] as const) {
        const value = String(raw || '')
          .trim()
          .toLowerCase();
        if (!value || (type === 'phone' && value.replace(/\D/g, '').length < 7))
          continue;
        const key = `${type}:${value}`;
        const group = groups.get(key) || { type, value, records: [] };
        group.records.push(item);
        groups.set(key, group);
      }
    }
    return {
      success: true,
      data: [...groups.values()].filter((group) => group.records.length > 1),
    };
  }

  async mergeLeads(masterId: string, duplicateIds: string[], currentUser: any) {
    if (
      !Types.ObjectId.isValid(masterId) ||
      !Array.isArray(duplicateIds) ||
      duplicateIds.some((id) => !Types.ObjectId.isValid(id))
    )
      throw new BadRequestException(
        'Choose one primary lead and valid duplicates',
      );
    masterId = new Types.ObjectId(masterId).toHexString();
    const ids = [
      ...new Set(
        duplicateIds.map((id) => new Types.ObjectId(id).toHexString()),
      ),
    ];
    if (!ids.length || ids.length > 20 || ids.includes(masterId))
      throw new BadRequestException(
        'Choose one primary lead and 1 to 20 duplicates',
      );
    const context = getTenantContext();
    if (!context?.tenantId || !currentUser?.userId)
      throw new ForbiddenException('Company and user context are required');
    const selected = [masterId, ...ids];
    return this.leadModel.db.transaction(async (session) => {
      const records = [];
      for (const id of selected)
        records.push((await this.findOne(id, currentUser)).data);
      const [master, ...duplicates] = records;
      if (records.some((item) => item.mergedIntoLeadId))
        throw new ConflictException('A selected lead has already been merged');
      if (master.isActive === false)
        throw new ConflictException('The primary lead must be active');
      if (duplicates.some((item) => item.isActive === false))
        throw new ConflictException('Archived leads cannot be merged');
      if (
        duplicates.some(
          (item) =>
            String(item.officeId || '') !== String(master.officeId || ''),
        )
      )
        throw new ConflictException(
          'Leads from different offices cannot be merged',
        );

      // A conversion belongs to its source lead and must not be guessed or reassigned.
      const converted = await this.customerModel
        .findOne({
          sourceLeadId: { $in: selected.map((id) => new Types.ObjectId(id)) },
        })
        .session(session)
        .lean();
      if (converted)
        throw new ConflictException(
          'Convert/resolve the linked customer before merging these leads',
        );

      for (const id of [...selected].sort()) {
        const claim = await this.leadModel.updateOne(
          {
            _id: id,
            mergedIntoLeadId: { $exists: false },
            isActive: { $ne: false },
          },
          { $inc: { mergeRevision: 1 } },
          { session, timestamps: false },
        );
        if (claim.matchedCount !== 1)
          throw new ConflictException(
            'A selected lead is no longer available for merging',
          );
      }

      const changes: Record<string, unknown> = {};
      for (const field of [
        'email',
        'phone',
        'company',
        'source',
        'notes',
      ] as const) {
        if (!master[field]) {
          const source = duplicates.find((item) => item[field]);
          if (source) changes[field] = source[field];
        }
      }
      const mergedFields = {
        ...duplicates.reduce(
          (all, item) => ({ ...all, ...(item.customFields || {}) }),
          {},
        ),
        ...(master.customFields || {}),
      };
      changes.customFields = await this.customization.validateValues(
        'leads',
        mergedFields,
        mergedFields,
        true,
      );

      const duplicateObjectIds = ids.map((id) => new Types.ObjectId(id));
      const counts: Record<string, number> = {};
      await runWithTenant({ ...context, allOffices: true }, async () => {
        for (const [name, model, filter, update] of [
          [
            'tasks',
            this.taskModel,
            { leadId: { $in: duplicateObjectIds } },
            { $set: { leadId: master._id } },
          ],
          [
            'deals',
            this.dealModel,
            { sourceLeadId: { $in: duplicateObjectIds } },
            { $set: { sourceLeadId: master._id } },
          ],
          [
            'followUps',
            this.followUpModel,
            { entityType: 'LEAD', entityId: { $in: duplicateObjectIds } },
            { $set: { entityId: master._id } },
          ],
          [
            'activities',
            this.activityModel,
            {
              entityType: { $in: ['LEAD', 'Lead'] },
              entityId: { $in: duplicateObjectIds },
            },
            { $set: { entityId: master._id, entityType: 'Lead' } },
          ],
          [
            'notes',
            this.noteModel,
            {
              entityType: { $in: ['LEAD', 'Lead'] },
              entityId: { $in: duplicateObjectIds },
            },
            { $set: { entityId: master._id, entityType: 'LEAD' } },
          ],
          [
            'comments',
            this.commentModel,
            {
              entityType: { $in: ['LEAD', 'Lead'] },
              entityId: { $in: duplicateObjectIds },
            },
            { $set: { entityId: master._id, entityType: 'LEAD' } },
          ],
          [
            'files',
            this.fileModel,
            {
              entityType: { $in: ['LEAD', 'Lead'] },
              entityId: { $in: duplicateObjectIds },
            },
            { $set: { entityId: master._id, entityType: 'LEAD' } },
          ],
        ] as const) {
          const result = await model.updateMany(filter, update, { session });
          counts[name] = result.modifiedCount;
        }
      });
      await this.leadModel.updateMany(
        { _id: { $in: duplicateObjectIds } },
        { $set: { isActive: false, mergedIntoLeadId: master._id } },
        { session },
      );
      await this.leadModel.updateOne(
        { _id: master._id },
        { $set: changes },
        { session, runValidators: true },
      );
      await this.businessAudit.create(
        {
          userId: new Types.ObjectId(currentUser.userId),
          action: 'MERGE',
          module: 'LEADS',
          entityId: master._id,
          entityType: 'Lead',
          metadata: {
            duplicateIds: ids,
            movedReferences: counts,
            changedFields: Object.keys(changes),
            valuesRedacted: true,
            accountId: currentUser.accountId,
          },
          before: { leadIds: selected },
          after: { primaryLeadId: masterId, archivedLeadIds: ids },
        },
        session,
      );
      return {
        success: true,
        data: {
          primaryLeadId: masterId,
          archivedLeadIds: ids,
          movedReferences: counts,
        },
      };
    });
  }

  async update(
    id: string,
    data: UpdateLeadDto,
    userId: string,
    currentUser: any,
  ) {
    return this.businessAudit.mutate(
      this.leadModel,
      id,
      userId,
      'LEADS',
      'Lead',
      'UPDATE',
      () => this.updateRecord(id, data, userId, currentUser),
    );
  }

  async updateStatus(
    id: string,
    status: LeadStatus,
    userId: string,
    currentUser: any,
  ) {
    return this.businessAudit.mutate(
      this.leadModel,
      id,
      userId,
      'LEADS',
      'Lead',
      'UPDATE',
      () => this.updateStatusRecord(id, status, userId, currentUser),
    );
  }

  async assignLead(
    id: string,
    assignedTo: string,
    userId: string,
    currentUser: any,
  ) {
    return this.businessAudit.mutate(
      this.leadModel,
      id,
      userId,
      'LEADS',
      'Lead',
      'UPDATE',
      () => this.assignLeadRecord(id, assignedTo, userId, currentUser),
    );
  }

  async delete(id: string, userId: string, currentUser: any) {
    return this.businessAudit.mutate(
      this.leadModel,
      id,
      userId,
      'LEADS',
      'Lead',
      'DELETE',
      () => this.deleteRecord(id, userId, currentUser),
    );
  }

  async convertToCustomer(leadId: string, userId: string, currentUser: any) {
    return this.businessAudit.mutate(
      this.leadModel,
      leadId,
      userId,
      'LEADS',
      'Lead',
      'CONVERT',
      () => this.convertToCustomerRecord(leadId, userId, currentUser),
    );
  }

  async exportCsv(currentUser: any, query: any = {}) {
    const result = await this.findAll(
      { ...query, page: 1, limit: 5000 },
      currentUser,
    );
    return this.customization.toCsv('leads', result.data.items);
  }

  async create(data: CreateLeadDto, currentUser: any) {
    return this.subscriptionsService.withResourceWrite(
      currentUser.tenantId,
      () => this.createWithQuota(data, currentUser),
    );
  }

  private async createWithQuota(data: CreateLeadDto, currentUser: any) {
    requireContactDetails(data);
    await this.usersService.assertActiveTenantMember(
      data.assignedTo || currentUser.userId,
      currentUser.tenantId,
    );
    const customFields = await this.customization.validateValues(
      'leads',
      data.customFields,
      {},
      true,
    );
    const tenantId = currentUser?.tenantId;
    if (tenantId) {
      const now = new Date();
      const monthStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
      );
      const current = await runWithTenant({ tenantId }, () =>
        this.leadModel
          .countDocuments({ tenantId, createdAt: { $gte: monthStart } })
          .exec(),
      );
      await this.subscriptionsService.assertTenantUsageLimit(
        tenantId,
        'CRM',
        'leads_per_month',
        current + 1,
      );
    }
    const lead = await this.leadModel.create({
      ...data,
      customFields,
      createdBy: new Types.ObjectId(currentUser.userId),
      assignedTo: new Types.ObjectId(data.assignedTo || currentUser.userId),
    });

    await this.activitiesService.log({
      type: ActivityType.LEAD_CREATED,
      userId: new Types.ObjectId(currentUser.userId),
      entityId: lead._id.toString(),
      entityType: 'Lead',
    });

    return {
      success: true,
      message: 'Lead created successfully',
      data: lead,
    };
  }

  async findAll(query: any, currentUser: any) {
    const {
      status,
      assignedTo,
      page = 1,
      limit = 10,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;
    const customization = await this.customization.get();
    if (
      status &&
      !customization.leadStatuses.some((item) => item.key === status)
    )
      throw new BadRequestException('Invalid lead status');

    const filter: any = {
      isActive: { $ne: false },
      mergedIntoLeadId: { $exists: false },
    };
    Object.assign(
      filter,
      this.customization.customFieldFilters(customization, 'leads', query),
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
    } else {
      filter.$or = [
        { assignedTo: new Types.ObjectId(currentUser.userId) },
        { createdBy: new Types.ObjectId(currentUser.userId) },
      ];
    }

    if (status) filter.status = status;
    if (assignedTo) filter.assignedTo = new Types.ObjectId(assignedTo);

    if (search) {
      const searchFilter: any = {
        $or: [
          { name: { $regex: literalSearch(search), $options: 'i' } },
          { email: { $regex: literalSearch(search), $options: 'i' } },
          { company: { $regex: literalSearch(search), $options: 'i' } },
        ],
      };
      searchFilter.$or.push(
        ...this.customization.searchClauses(customization, 'leads', search),
      );

      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, searchFilter];
        delete filter.$or;
      } else {
        filter.$or = searchFilter.$or;
      }
    }

    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.leadModel
        .find(filter)
        .populate('assignedTo', 'firstName lastName email')
        .populate('createdBy', 'firstName lastName email')
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.leadModel.countDocuments(filter),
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

  async findOne(id: string, currentUser: any) {
    const lead = await this.leadModel
      .findById(id)
      .populate('assignedTo', 'firstName lastName email')
      .populate('createdBy', 'firstName lastName email')
      .exec();

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }
    if (lead.mergedIntoLeadId || lead.isActive === false)
      throw new ConflictException('This lead was archived after a merge');

    // Check access
    if (!hasCompanyRecordAccess(currentUser)) {
      const isOwner =
        lead.assignedTo?._id?.toString() === currentUser.userId ||
        lead.createdBy?._id?.toString() === currentUser.userId;

      if (!isOwner && !currentUser?.canViewHierarchy) {
        throw new ForbiddenException('You do not have access to this lead');
      }

      if (!isOwner && currentUser?.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const assignedToId = lead.assignedTo?._id?.toString();
        const createdById = lead.createdBy?._id?.toString();

        const isSubordinate = subordinateIds.some(
          (id) => id === assignedToId || id === createdById,
        );
        if (!isSubordinate) {
          throw new ForbiddenException('You do not have access to this lead');
        }
      }
    }

    return {
      success: true,
      data: lead,
    };
  }

  private async updateRecord(
    id: string,
    data: UpdateLeadDto,
    userId: string,
    currentUser: any,
  ) {
    // Check access first
    const previous = (await this.findOne(id, currentUser)).data;
    requireContactDetails({
      email: data.email === undefined ? previous.email : data.email,
      phone: data.phone === undefined ? previous.phone : data.phone,
    });
    const updateData: any = { ...data };
    if (data.assignedTo) {
      await this.usersService.assertActiveTenantMember(
        data.assignedTo,
        currentUser.tenantId,
      );
      updateData.assignedTo = new Types.ObjectId(data.assignedTo);
    }
    if (data.customFields !== undefined)
      updateData.customFields = await this.customization.validateValues(
        'leads',
        data.customFields,
        previous.customFields || {},
      );
    if (
      data.status &&
      !(await this.customization.get()).leadStatuses.some(
        (item) => item.key === data.status,
      )
    )
      throw new BadRequestException('Invalid lead status');

    const lead = await this.leadModel
      .findByIdAndUpdate(
        id,
        { ...updateData, updatedAt: new Date() },
        { returnDocument: 'after' },
      )
      .populate('assignedTo', 'firstName lastName email')
      .populate('createdBy', 'firstName lastName email');

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    await this.activitiesService.log({
      type: ActivityType.LEAD_UPDATED,
      userId: new Types.ObjectId(userId),
      entityId: lead._id,
      entityType: 'Lead',
    });

    return {
      success: true,
      message: 'Lead updated successfully',
      data: lead,
    };
  }

  private async updateStatusRecord(
    id: string,
    status: LeadStatus,
    userId: string,
    currentUser: any,
  ) {
    await this.findOne(id, currentUser);
    if (
      !(await this.customization.get()).leadStatuses.some(
        (item) => item.key === status,
      )
    )
      throw new BadRequestException('Invalid lead status');

    const lead = await this.leadModel.findByIdAndUpdate(
      id,
      { status, updatedAt: new Date() },
      { returnDocument: 'after' },
    );

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    await this.activitiesService.log({
      type: ActivityType.LEAD_UPDATED,
      userId: new Types.ObjectId(userId),
      entityId: lead._id,
      entityType: 'Lead',
      metadata: { status },
    });

    return {
      success: true,
      message: 'Status updated successfully',
      data: lead,
    };
  }

  private async assignLeadRecord(
    id: string,
    assignedTo: string,
    userId: string,
    currentUser: any,
  ) {
    await this.findOne(id, currentUser);
    await this.usersService.assertActiveTenantMember(
      assignedTo,
      currentUser.tenantId,
    );

    const lead = await this.leadModel
      .findByIdAndUpdate(
        id,
        { assignedTo: new Types.ObjectId(assignedTo), updatedAt: new Date() },
        { returnDocument: 'after' },
      )
      .populate('assignedTo', 'firstName lastName email');

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    await this.activitiesService.log({
      type: ActivityType.LEAD_UPDATED,
      userId: new Types.ObjectId(userId),
      entityId: lead._id,
      entityType: 'Lead',
      metadata: { assignedTo },
    });

    return {
      success: true,
      message: 'Lead assigned successfully',
      data: lead,
    };
  }

  private async deleteRecord(id: string, userId: string, currentUser: any) {
    const lead = await this.leadModel.findById(id);

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    // Check access
    if (!hasCompanyRecordAccess(currentUser)) {
      const isOwner =
        lead.assignedTo?.toString() === currentUser.userId ||
        lead.createdBy?.toString() === currentUser.userId;

      if (!isOwner && !currentUser?.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to delete this lead',
        );
      }

      if (!isOwner && currentUser?.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const assignedToId = lead.assignedTo?.toString();
        const createdById = lead.createdBy?.toString();

        const isSubordinate = subordinateIds.some(
          (id) => id === assignedToId || id === createdById,
        );
        if (!isSubordinate) {
          throw new ForbiddenException(
            'You do not have access to delete this lead',
          );
        }
      }
    }

    await this.leadModel.findByIdAndDelete(id);

    await this.activitiesService.log({
      type: ActivityType.LEAD_DELETED,
      userId: new Types.ObjectId(userId),
      entityId: lead._id,
      entityType: 'Lead',
    });

    return {
      success: true,
      message: 'Lead deleted successfully',
    };
  }

  private async convertToCustomerRecord(
    leadId: string,
    userId: string,
    currentUser: any,
  ) {
    const lead = (await this.findOne(leadId, currentUser)).data;

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    const wonStatus = (await this.customization.get()).leadStatuses.find(
      (status) => status.outcome === 'won',
    );
    if (!wonStatus)
      throw new BadRequestException(
        'Configure a won lead status before converting leads',
      );
    // A unique sourceLeadId index and lookup make retries/concurrent submissions idempotent.
    let customer = await this.customersService.findBySourceLeadId(
      String(lead._id),
    );
    if (!customer) {
      const assigned = lead.assignedTo as any;
      const ownerId = String(assigned?._id || assigned || userId);
      try {
        customer = await this.customersService.create({
          name: lead.name,
          email: lead.email,
          phone: lead.phone,
          company: lead.company,
          ownerId: new Types.ObjectId(ownerId),
          sourceLeadId: lead._id,
        });
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
        customer = await this.customersService.findBySourceLeadId(
          String(lead._id),
        );
        if (!customer) throw error;
      }
    }
    if (lead.status !== wonStatus.key) {
      lead.status = wonStatus.key as LeadStatus;
      await lead.save();
    }

    await this.activitiesService.log({
      type: ActivityType.LEAD_CONVERTED,
      userId: new Types.ObjectId(userId),
      entityId: lead._id,
      entityType: 'Lead',
      metadata: { customerId: customer._id },
    });

    return {
      success: true,
      message: 'Lead converted to customer successfully',
      data: customer,
    };
  }
}
