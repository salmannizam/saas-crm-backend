import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { getTenantContext } from '../common/tenancy/tenant-context';
import { SaveOfficeDto } from './dto/save-office.dto';
import { Office } from './schemas/office.schema';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';

@Injectable()
export class OfficesService {
  constructor(
    @InjectModel(Office.name) private readonly officeModel: Model<Office>,
    private readonly subscriptionsService: SubscriptionsService,
  ) {}

  async list() {
    this.requireTenant();
    const offices = await this.officeModel
      .find()
      .sort({ name: 1 })
      .populate('parentOfficeId', 'name code')
      .lean()
      .exec();
    return {
      success: true,
      data: offices.map((office: any) => this.present(office)),
    };
  }

  async initializeDefault() {
    this.requireTenant();
    return this.officeModel.updateOne(
      { code: 'MAIN' },
      {
        $setOnInsert: {
          name: 'Main Office',
          code: 'MAIN',
          address: {},
          status: 'active',
        },
      },
      { upsert: true, setDefaultsOnInsert: true },
    );
  }

  async create(dto: SaveOfficeDto) {
    return this.subscriptionsService.withResourceWrite(
      this.requireTenant(),
      () => this.createWithQuota(dto),
    );
  }

  private async createWithQuota(dto: SaveOfficeDto) {
    const tenantId = this.requireTenant();
    const currentOffices = await this.officeModel.countDocuments({
      tenantId,
      status: 'active',
    });
    await this.subscriptionsService.assertTenantUsageLimit(
      tenantId,
      'CRM',
      'offices',
      currentOffices + 1,
    );
    const code = this.code(dto.code);
    await this.validateParent(dto.parentOfficeId);
    if (await this.officeModel.exists({ tenantId, code }))
      throw new ConflictException('Office code already exists in this company');
    const office = await this.officeModel.create({
      ...dto,
      code,
      parentOfficeId: dto.parentOfficeId || null,
    });
    return { success: true, data: this.present(office) };
  }

  async update(id: string, dto: Partial<SaveOfficeDto>) {
    return this.subscriptionsService.withResourceWrite(
      this.requireTenant(),
      () => this.updateWithQuota(id, dto),
    );
  }

  private async updateWithQuota(id: string, dto: Partial<SaveOfficeDto>) {
    const tenantId = this.requireTenant();
    const office = await this.officeModel.findById(id).exec();
    if (!office)
      throw new NotFoundException('Office not found in this company');
    if (dto.status === 'active' && office.status !== 'active') {
      const currentOffices = await this.officeModel.countDocuments({
        tenantId,
        status: 'active',
      });
      await this.subscriptionsService.assertTenantUsageLimit(
        tenantId,
        'CRM',
        'offices',
        currentOffices + 1,
      );
    }
    if (dto.parentOfficeId !== undefined) {
      if (dto.parentOfficeId === id)
        throw new BadRequestException('An office cannot be its own parent');
      await this.validateParent(dto.parentOfficeId);
      let parentId = dto.parentOfficeId || null;
      const visited = new Set([id]);
      while (parentId) {
        if (visited.has(parentId))
          throw new BadRequestException(
            'Office hierarchy cannot contain a cycle',
          );
        visited.add(parentId);
        const parent: any = await this.officeModel
          .findById(parentId)
          .select('parentOfficeId')
          .lean()
          .exec();
        parentId = parent?.parentOfficeId?.toString() || null;
      }
      office.parentOfficeId = dto.parentOfficeId
        ? new Types.ObjectId(dto.parentOfficeId)
        : null;
    }
    if (dto.name !== undefined) office.name = dto.name.trim();
    if (dto.code !== undefined) office.code = this.code(dto.code);
    if (dto.address !== undefined) office.address = dto.address;
    if (dto.status !== undefined) office.status = dto.status;
    try {
      await office.save();
    } catch (error) {
      if ((error as any)?.code === 11000)
        throw new ConflictException(
          'Office code already exists in this company',
        );
      throw error;
    }
    return {
      success: true,
      data: this.present(
        await this.officeModel
          .findById(office._id)
          .populate('parentOfficeId', 'name code')
          .lean(),
      ),
    };
  }

  async assignMembershipOffices(
    membershipId: string,
    officeIds: string[],
    allOffices: boolean,
  ) {
    const tenantId = this.requireTenant();
    if (!Array.isArray(officeIds))
      throw new BadRequestException('Office assignments must be an array');
    const uniqueIds = [...new Set(officeIds)];
    if (uniqueIds.some((id) => !Types.ObjectId.isValid(id)))
      throw new BadRequestException('Invalid office ID');
    if (!allOffices && uniqueIds.length === 0)
      throw new BadRequestException(
        'Select at least one office or choose all offices',
      );
    const validCount = await this.officeModel.countDocuments({
      _id: { $in: uniqueIds },
      tenantId,
      status: 'active',
    });
    if (validCount !== uniqueIds.length)
      throw new BadRequestException(
        'Every assigned office must be active and belong to this company',
      );
    return {
      officeIds: uniqueIds.map((id) => new Types.ObjectId(id)),
      allOffices,
    };
  }

  async activeOfficeIds(tenantId: string) {
    return this.officeModel
      .find({ tenantId, status: 'active' })
      .distinct('_id');
  }

  private async validateParent(parentOfficeId?: string | null) {
    if (!parentOfficeId) return;
    if (
      !Types.ObjectId.isValid(parentOfficeId) ||
      !(await this.officeModel.exists({
        _id: parentOfficeId,
        status: 'active',
      }))
    ) {
      throw new BadRequestException(
        'Parent office must be active and belong to this company',
      );
    }
  }
  private requireTenant() {
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId) throw new BadRequestException('Company context is required');
    return tenantId;
  }
  private code(value: string) {
    if (typeof value !== 'string' || !/^[a-z0-9_-]+$/i.test(value.trim()))
      throw new BadRequestException(
        'Office code may contain only letters, numbers, underscores, and hyphens',
      );
    return value.trim().toUpperCase();
  }
  private present(office: any) {
    return {
      id: office._id?.toString?.() || office._id,
      name: office.name,
      code: office.code,
      parentOfficeId:
        office.parentOfficeId?._id?.toString?.() ||
        office.parentOfficeId?.toString?.() ||
        null,
      parentOffice: office.parentOfficeId?.name
        ? {
            id: office.parentOfficeId._id.toString(),
            name: office.parentOfficeId.name,
            code: office.parentOfficeId.code,
          }
        : null,
      address: office.address || {},
      status: office.status,
      createdAt: office.createdAt,
      updatedAt: office.updatedAt,
    };
  }
}
