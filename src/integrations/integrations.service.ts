import { Tenant } from '../tenants/schemas/tenant.schema';
import { Office } from '../offices/schemas/office.schema';
import { getTenantContext } from '../common/tenancy/tenant-context';
import { createHmac, timingSafeEqual } from 'crypto';
import { runWithTenant } from '../common/tenancy/tenant-context';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Integration,
  IntegrationDocument,
  IntegrationProvider,
  LeadAssignmentMode,
} from './schemas/integration.schema';
import { CreateIntegrationDto } from './dto/create-integration.dto';
import { UpdateIntegrationDto } from './dto/update-integration.dto';
import { Lead, LeadDocument, LeadStatus } from '../leads/schemas/lead.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { ActivitiesService } from '../activities/activities.service';
import { ActivityType } from 'src/activities/schemas/activity.schema';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';

@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);
  constructor(
    @InjectModel(Tenant.name) private tenantModel: Model<Tenant>,
    @InjectModel(Office.name) private officeModel: Model<Office>,
    @InjectModel(Integration.name)
    private integrationModel: Model<IntegrationDocument>,
    @InjectModel(Lead.name) private leadModel: Model<LeadDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Role.name) private roleModel: Model<RoleDocument>,
    private activitiesService: ActivitiesService,
    private subscriptionsService: SubscriptionsService,
  ) {}

  // ==================== CRUD ====================

  async create(data: CreateIntegrationDto, currentUser: any) {
    await this.validateIntegration(data);
    const scope = getTenantContext();
    const office: any = await this.officeModel
      .findOne({
        status: 'active',
        ...(scope?.allOffices === false
          ? { _id: { $in: scope.officeIds || [] } }
          : {}),
      })
      .sort({ createdAt: 1 })
      .exec();
    if (!office)
      throw new BadRequestException(
        'An active office is required for integration leads',
      );
    const integration = await this.integrationModel.create({
      officeId: office._id,
      ...data,
      assignedUserId: data.assignedUserId
        ? new Types.ObjectId(data.assignedUserId)
        : undefined,
      assignedRoleId: data.assignedRoleId
        ? new Types.ObjectId(data.assignedRoleId)
        : undefined,
      createdBy: new Types.ObjectId(currentUser.userId),
    });

    return {
      success: true,
      message: 'Integration created successfully',
      data: this.present(integration),
    };
  }

  async findAll(query: any = {}) {
    const { page = 1, limit = 20, provider, isActive } = query;
    const filter: any = {};
    if (provider) filter.provider = provider;
    if (isActive !== undefined)
      filter.isActive = isActive === 'true' || isActive === true;

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.integrationModel
        .find(filter)
        .populate('assignedUserId', 'firstName lastName email')
        .populate('assignedRoleId', 'name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),
      this.integrationModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data: {
        items: data.map((item) => this.present(item)),
        meta: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
    };
  }

  async findOne(id: string) {
    const integration = await this.integrationModel
      .findById(id)
      .populate('assignedUserId', 'firstName lastName email')
      .populate('assignedRoleId', 'name');

    if (!integration) throw new NotFoundException('Integration not found');

    return { success: true, data: this.present(integration) };
  }

  async update(id: string, data: UpdateIntegrationDto, currentUser: any) {
    const existing = await this.integrationModel
      .findById(id)
      .select('+credentials')
      .exec();
    if (!existing) throw new NotFoundException('Integration not found');
    await this.validateIntegration({ ...existing.toObject(), ...data });
    const updateData: any = { ...data, updatedAt: new Date() };
    if (data.assignedUserId)
      updateData.assignedUserId = new Types.ObjectId(data.assignedUserId);
    if (data.assignedRoleId)
      updateData.assignedRoleId = new Types.ObjectId(data.assignedRoleId);

    updateData.updatedBy = new Types.ObjectId(currentUser.userId);
    const integration = await this.integrationModel.findByIdAndUpdate(
      id,
      updateData,
      { returnDocument: 'after', runValidators: true },
    );
    if (!integration) throw new NotFoundException('Integration not found');

    return {
      success: true,
      message: 'Integration updated',
      data: this.present(integration),
    };
  }

  async delete(id: string, currentUser: any) {
    const integration = await this.integrationModel.findByIdAndDelete(id, {
      deletedBy: new Types.ObjectId(currentUser.userId),
    });
    if (!integration) throw new NotFoundException('Integration not found');

    return { success: true, message: 'Integration deleted' };
  }

  // ==================== LEAD DISTRIBUTION ====================

  private async getTargetUserId(
    integration: IntegrationDocument,
  ): Promise<string> {
    if (
      integration.assignmentMode === LeadAssignmentMode.FIXED_USER &&
      integration.assignedUserId
    ) {
      if (
        !(await this.userModel.exists({
          _id: integration.assignedUserId,
          isActive: true,
        }))
      )
        throw new BadRequestException('Assigned user is unavailable');
      return integration.assignedUserId.toString();
    }

    if (!integration.assignedRoleId) {
      throw new BadRequestException(
        'No assignment configured for this integration',
      );
    }

    // Get active users with this role
    const users = await this.userModel
      .find({
        roleId: integration.assignedRoleId,
        isActive: true,
      })
      .select('_id')
      .sort({ createdAt: 1 });

    if (users.length === 0) {
      throw new BadRequestException('No active users found for assigned role');
    }

    if (integration.assignmentMode === LeadAssignmentMode.ROLE_BASED) {
      // Random selection
      const randomIndex = Math.floor(Math.random() * users.length);
      return users[randomIndex]._id.toString();
    }

    // ROUND_ROBIN
    const nextIndex = integration.lastAssignedIndex % users.length;
    const targetUserId = users[nextIndex]._id.toString();

    // Update lastAssignedIndex
    await this.integrationModel.findByIdAndUpdate(integration._id, {
      lastAssignedIndex: nextIndex + 1,
    });

    return targetUserId;
  }

  // ==================== WEBHOOK PROCESSORS ====================

  private async createLeadFromIntegration(
    integration: IntegrationDocument,
    leadData: {
      name: string;
      email: string;
      phone?: string;
      company?: string;
      source?: string;
      notes?: string;
    },
    externalEventId: string,
  ) {
    const existing = await this.leadModel
      .findOne({ integrationId: integration._id, externalEventId })
      .exec();
    if (existing) return existing;
    const assignedTo = await this.getTargetUserId(integration);
    const tenantId = String((integration as any).tenantId || '');
    if (!Types.ObjectId.isValid(tenantId))
      throw new BadRequestException(
        'Integration company context is unavailable',
      );
    await this.subscriptionsService.assertTenantFeature(
      tenantId,
      'CRM',
      'crm.integrations',
    );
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

    const lead: any = await this.leadModel.create({
      integrationId: integration._id,
      externalEventId,
      tenantId: new Types.ObjectId(tenantId),
      name: leadData.name,
      email: leadData.email,
      phone: leadData.phone || undefined,
      company: leadData.company || undefined,
      source: leadData.source || integration.provider,
      notes: leadData.notes || `Lead from ${integration.provider} integration`,
      status: LeadStatus.NEW,
      assignedTo: new Types.ObjectId(assignedTo),
      createdBy: new Types.ObjectId(assignedTo), // System created
    } as any);

    // Update integration stats
    await this.integrationModel.findByIdAndUpdate(integration._id, {
      $inc: { totalLeadsReceived: 1, totalLeadsCreated: 1 },
      lastSyncAt: new Date(),
    });

    // Log activity
    await this.activitiesService.log({
      type: ActivityType.LEAD_CREATED,
      userId: new Types.ObjectId(assignedTo),
      entityId: lead._id,
      entityType: 'Lead',
      metadata: {
        source: integration.provider,
        integrationId: integration._id,
      },
    });

    return lead;
  }

  private present(integration: any) {
    const result = integration.toObject?.() || { ...integration };
    delete result.credentials;
    return result;
  }

  private async validateIntegration(data: any) {
    if (
      ![IntegrationProvider.WEBHOOK, IntegrationProvider.GOOGLE].includes(
        data.provider,
      )
    ) {
      throw new BadRequestException(
        'Only custom webhooks and Google lead forms are supported. Native Meta and LinkedIn ingestion is not enabled.',
      );
    }
    const key =
      data.provider === IntegrationProvider.GOOGLE
        ? 'google_key'
        : 'webhookSecret';
    if (
      typeof data.credentials?.[key] !== 'string' ||
      data.credentials[key].length < 32
    )
      throw new BadRequestException(
        `${key} must contain at least 32 characters`,
      );
    if (
      data.assignedUserId &&
      !(await this.userModel.exists({
        _id: data.assignedUserId,
        isActive: true,
      }))
    )
      throw new BadRequestException(
        'Assigned user must be active in this company',
      );
    if (
      data.assignedRoleId &&
      !(await this.roleModel.exists({
        _id: data.assignedRoleId,
        isActive: true,
      }))
    )
      throw new BadRequestException(
        'Assigned role must belong to this company',
      );
  }

  async receiveWebhook(
    id: string,
    body: any,
    rawBody: Buffer | undefined,
    headers: Record<string, any>,
  ) {
    if (!Types.ObjectId.isValid(id))
      throw new NotFoundException('Integration not found');
    const integration: any = await this.integrationModel
      .findOne({ _id: id, isActive: true })
      .select('+credentials')
      .exec();
    if (
      !integration?.tenantId ||
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body)
    )
      throw new NotFoundException('Integration unavailable');
    const equal = (a: unknown, b: unknown) => {
      if (typeof a !== 'string' || typeof b !== 'string' || a.length < 32)
        return false;
      const left = Buffer.from(a);
      const right = Buffer.from(b);
      return left.length === right.length && timingSafeEqual(left, right);
    };
    let eventId: string;
    if (integration.provider === IntegrationProvider.GOOGLE) {
      if (!equal(integration.credentials?.google_key, body.google_key))
        throw new UnauthorizedException('Invalid webhook credentials');
      eventId = body.lead_id;
    } else if (integration.provider === IntegrationProvider.WEBHOOK) {
      eventId = headers['x-integration-event-id'];
      const timestamp = headers['x-integration-timestamp'];
      if (
        !rawBody ||
        !/^\d{10}$/.test(timestamp || '') ||
        Math.abs(Date.now() / 1000 - Number(timestamp)) > 300
      )
        throw new UnauthorizedException(
          'Webhook timestamp is invalid or expired',
        );
      const secret = integration.credentials?.webhookSecret;
      if (typeof secret !== 'string' || secret.length < 32)
        throw new UnauthorizedException('Webhook is not configured');
      const expected = createHmac('sha256', secret)
        .update(`${eventId}.${timestamp}.`)
        .update(rawBody)
        .digest('hex');
      if (!equal(expected, headers['x-integration-signature']))
        throw new UnauthorizedException('Invalid webhook signature');
    } else throw new BadRequestException('This provider is not enabled');
    if (typeof eventId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(eventId))
      throw new BadRequestException('A valid unique event ID is required');
    if (
      !(await this.tenantModel.exists({
        _id: integration.tenantId,
        status: 'active',
      }))
    )
      throw new NotFoundException('Company unavailable');
    if (
      !integration.officeId ||
      !(await this.officeModel.exists({
        _id: integration.officeId,
        tenantId: integration.tenantId,
        status: 'active',
      }))
    )
      throw new BadRequestException('Integration office is unavailable');
    return runWithTenant(
      {
        tenantId: String(integration.tenantId),
        officeIds: [String(integration.officeId)],
        allOffices: false,
      },
      async () => {
        const columns = Array.isArray(body.user_column_data)
          ? body.user_column_data
          : [];
        const column = (key: string) =>
          columns.find(
            (item: any) => item.column_id === key || item.column_name === key,
          )?.string_value;
        const mapping = integration.settings?.fieldMapping || {};
        const value = (key: string) => body[mapping[key] || key];
        const leadData =
          integration.provider === IntegrationProvider.GOOGLE
            ? {
                name: column('FULL_NAME') || column('FIRST_NAME'),
                email: column('EMAIL'),
                phone: column('PHONE_NUMBER'),
                company: column('COMPANY_NAME'),
              }
            : {
                name: value('name'),
                email: value('email'),
                phone: value('phone'),
                company: value('company'),
              };
        if (
          typeof leadData.name !== 'string' ||
          !leadData.name.trim() ||
          leadData.name.length > 200 ||
          typeof leadData.email !== 'string' ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leadData.email) ||
          leadData.email.length > 254
        )
          throw new BadRequestException(
            'A valid lead name and email are required',
          );
        for (const key of ['phone', 'company'] as const)
          if (
            leadData[key] !== undefined &&
            (typeof leadData[key] !== 'string' || leadData[key].length > 200)
          )
            throw new BadRequestException(`Invalid ${key}`);
        try {
          const lead = await this.subscriptionsService.withResourceWrite(
            String(integration.tenantId),
            () =>
              this.createLeadFromIntegration(integration, leadData, eventId),
          );
          return { success: true, data: { leadId: String(lead._id) } };
        } catch (error) {
          if ((error as any)?.code !== 11000) throw error;
          const lead = await this.leadModel
            .findOne({
              integrationId: integration._id,
              externalEventId: eventId,
            })
            .exec();
          if (!lead) throw error;
          return {
            success: true,
            duplicate: true,
            data: { leadId: String(lead._id) },
          };
        }
      },
    );
  }

  // ==================== STATS ====================

  async getStats(integrationId?: string) {
    const filter = integrationId
      ? { _id: new Types.ObjectId(integrationId) }
      : {};

    const stats = await this.integrationModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: '$provider',
          count: { $sum: 1 },
          totalLeads: { $sum: '$totalLeadsReceived' },
          active: { $sum: { $cond: ['$isActive', 1, 0] } },
        },
      },
    ]);

    return {
      success: true,
      data: stats,
    };
  }
}
