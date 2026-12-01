import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { Tenant, TenantDocument } from './schemas/tenant.schema';
import {
  TenantEvent,
  TenantEventDocument,
} from './schemas/tenant-event.schema';
import { MembershipsService } from '../memberships/memberships.service';
import { RolesService } from '../roles/roles.service';
import { runWithTenant } from '../common/tenancy/tenant-context';
import { OfficesService } from '../offices/offices.service';
import { TenantDatabaseLocation } from './schemas/tenant-database-location.schema';
import { TenantDatabaseResolver } from './tenant-database-resolver.service';
import { defaultWorkspaceCustomization } from '../customization/workspace-customization';

const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'app',
  'auth',
  'billing',
  'companies',
  'company',
  'crm',
  'help',
  'login',
  'logout',
  'mail',
  'support',
  'www',
]);

@Injectable()
export class TenantsService {
  constructor(
    @InjectModel(Tenant.name)
    private readonly tenantModel: Model<TenantDocument>,
    @InjectModel(TenantEvent.name)
    private readonly eventModel: Model<TenantEventDocument>,
    private readonly membershipsService: MembershipsService,
    private readonly rolesService: RolesService,
    private readonly officesService: OfficesService,
    private readonly databaseResolver: TenantDatabaseResolver,
    @InjectModel(TenantDatabaseLocation.name)
    private readonly databaseLocationModel: Model<TenantDatabaseLocation>,
  ) {}

  async create(dto: CreateTenantDto, accountId: string) {
    return this.tenantModel.db.transaction(() =>
      this.createCompany(dto, accountId),
    );
  }

  private async createCompany(dto: CreateTenantDto, accountId: string) {
    const slug = dto.slug.trim().toLowerCase();
    if (RESERVED_SLUGS.has(slug))
      throw new BadRequestException('This company URL is reserved');
    try {
      const tenant = await this.tenantModel.create({
        name: dto.name.trim(),
        slug,
        region: dto.region?.trim(),
        ownerAccountId: new Types.ObjectId(accountId),
        status: 'active',
        settings: {
          timezone: 'UTC',
          currency: 'USD',
          customization: defaultWorkspaceCustomization(dto.businessType),
        },
      });
      if (!tenant)
        throw new BadRequestException('Company could not be initialized');
      try {
        await this.databaseLocationModel.create({
          tenantId: tenant._id,
          mode: 'shared',
          connectionKey: 'primary',
          status: 'ready',
        });
        await runWithTenant({ tenantId: tenant._id.toString() }, async () => {
          await this.rolesService.initializeTenantRoles(tenant._id.toString());
          await this.officesService.initializeDefault();
        });
        await this.membershipsService.createOwnerMembership(
          tenant._id.toString(),
          accountId,
        );
      } catch (error) {
        await this.databaseLocationModel.deleteOne({ tenantId: tenant._id });
        await this.tenantModel.deleteOne({ _id: tenant._id });
        throw error;
      }
      await this.record(tenant, accountId, 'created');
      return { success: true, data: this.toResponse(tenant) };
    } catch (error) {
      if ((error as any)?.code === 11000)
        throw new ConflictException('Company URL is already in use');
      throw error;
    }
  }

  async list(accountId: string) {
    const memberTenantIds =
      await this.membershipsService.accessibleTenantIds(accountId);
    const tenants = await this.tenantModel
      .find({
        $or: [
          { ownerAccountId: accountId },
          { _id: { $in: memberTenantIds }, status: 'active' },
        ],
        status: { $ne: 'deleted' },
      })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    return {
      success: true,
      data: tenants.map((tenant) => this.toResponse(tenant)),
    };
  }

  async get(id: string, accountId: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid company ID');
    const isOwner = await this.tenantModel.exists({
      _id: id,
      ownerAccountId: accountId,
    });
    const tenant = isOwner
      ? await this.tenantModel.findById(id).exec()
      : await this.membershipsService.assertMember(id, accountId);
    if (!tenant) throw new NotFoundException('Company not found');
    await this.databaseResolver.resolve(id);
    return { success: true, data: this.toResponse(tenant) };
  }

  async update(id: string, dto: UpdateTenantDto, accountId: string) {
    const tenant = await this.findOwned(id, accountId);
    if (tenant.status === 'deleted' || tenant.status === 'archived') {
      throw new BadRequestException(
        'Archived or deleted companies cannot be changed',
      );
    }
    const before = this.toResponse(tenant);
    const updates: Record<string, unknown> = {};
    if (dto.name !== undefined) updates.name = dto.name.trim();
    if (dto.slug !== undefined) {
      const slug = dto.slug.trim().toLowerCase();
      if (RESERVED_SLUGS.has(slug))
        throw new BadRequestException('This company URL is reserved');
      updates.slug = slug;
    }
    if (dto.region !== undefined) updates.region = dto.region.trim();
    if (dto.settings) {
      updates.settings = {
        ...tenant.settings,
        ...(dto.settings.timezone && { timezone: dto.settings.timezone }),
        ...(dto.settings.currency && {
          currency: dto.settings.currency.toUpperCase(),
        }),
      };
    }
    try {
      const updated = await this.tenantModel
        .findByIdAndUpdate(
          id,
          { $set: updates },
          { returnDocument: 'after', runValidators: true },
        )
        .exec();
      await this.record(updated!, accountId, 'updated', {
        before,
        after: this.toResponse(updated),
      });
      return { success: true, data: this.toResponse(updated) };
    } catch (error) {
      if ((error as any)?.code === 11000)
        throw new ConflictException('Company URL is already in use');
      throw error;
    }
  }

  suspend(id: string, accountId: string) {
    return this.transition(id, accountId, 'suspended');
  }
  reactivate(id: string, accountId: string) {
    return this.transition(id, accountId, 'active');
  }
  archive(id: string, accountId: string) {
    return this.transition(id, accountId, 'archived');
  }
  delete(id: string, accountId: string) {
    return this.transition(id, accountId, 'deleted');
  }

  private async transition(
    id: string,
    accountId: string,
    next: 'active' | 'suspended' | 'archived' | 'deleted',
  ) {
    const tenant = await this.findOwned(id, accountId);
    if (tenant.status === 'deleted')
      throw new BadRequestException('Company has already been deleted');
    if (tenant.status === 'archived' && next !== 'deleted')
      throw new BadRequestException('Archived companies cannot be reactivated');
    if (tenant.status === 'suspended' && next === 'suspended')
      return { success: true, data: this.toResponse(tenant) };
    const action = next === 'active' ? 'reactivated' : next;
    tenant.status = next;
    if (next === 'deleted') tenant.deletedAt = new Date();
    await tenant.save();
    await this.record(tenant, accountId, action);
    return { success: true, data: this.toResponse(tenant) };
  }

  private async findOwned(id: string, accountId: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid company ID');
    const tenant = await this.tenantModel
      .findOne({ _id: id, ownerAccountId: accountId })
      .exec();
    if (!tenant) throw new NotFoundException('Company not found');
    return tenant;
  }

  private async record(
    tenant: TenantDocument,
    accountId: string,
    action: string,
    details?: Record<string, unknown>,
  ) {
    await this.eventModel.create({
      tenantId: tenant._id,
      accountId: new Types.ObjectId(accountId),
      action,
      details,
    });
  }

  private toResponse(tenant: any) {
    return {
      id: tenant._id?.toString?.() ?? tenant._id,
      name: tenant.name,
      slug: tenant.slug,
      ownerAccountId:
        tenant.ownerAccountId?.toString?.() ?? tenant.ownerAccountId,
      status: tenant.status,
      region: tenant.region,
      settings: tenant.settings,
      createdAt: tenant.createdAt,
      updatedAt: tenant.updatedAt,
    };
  }
}
