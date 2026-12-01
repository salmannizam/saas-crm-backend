import { CatalogItemsService } from './catalog-items.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { hasCompanyRecordAccess } from '../common/security/record-access';
import { SettingsService } from '../settings/settings.service';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Quotation,
  QuotationDocument,
  QuotationStatus,
} from './schemas/quotation.schema';
import { CreateQuotationDto } from './dto/create-quotation.dto';
import { UpdateQuotationDto } from './dto/update-quotation.dto';
import { UsersService } from '../users/users.service';
import { ActivitiesService } from '../activities/activities.service';
import { ActivityType } from 'src/activities/schemas/activity.schema';

@Injectable()
export class QuotationsService {
  constructor(
    private readonly settings: SettingsService,
    @InjectModel(Quotation.name)
    private quotationModel: Model<QuotationDocument>,
    private usersService: UsersService,
    private activitiesService: ActivitiesService,
    private businessAudit: AuditLogsService,
    private catalog: CatalogItemsService,
  ) {}

  async update(
    id: string,
    data: UpdateQuotationDto,
    userId: string,
    currentUser?: any,
  ) {
    return this.businessAudit.mutate(
      this.quotationModel,
      id,
      userId,
      'QUOTATIONS',
      'Quotation',
      'UPDATE',
      () => this.updateRecord(id, data, userId, currentUser),
    );
  }

  async updateStatus(
    id: string,
    status: QuotationStatus,
    userId: string,
    currentUser?: any,
  ) {
    return this.businessAudit.mutate(
      this.quotationModel,
      id,
      userId,
      'QUOTATIONS',
      'Quotation',
      'UPDATE',
      () => this.updateStatusRecord(id, status, userId, currentUser),
    );
  }

  async delete(id: string, userId: string, currentUser?: any) {
    return this.businessAudit.mutate(
      this.quotationModel,
      id,
      userId,
      'QUOTATIONS',
      'Quotation',
      'DELETE',
      () => this.deleteRecord(id, userId, currentUser),
    );
  }

  private calculateTotals(items: any[], tax: number = 0, discount: number = 0) {
    if (!Array.isArray(items) || items.length < 1 || items.length > 100)
      throw new BadRequestException(
        'A quotation must contain 1 to 100 line items',
      );
    if (
      items.some(
        (item) =>
          !Number.isFinite(item.quantity) ||
          item.quantity <= 0 ||
          !Number.isFinite(item.price) ||
          item.price < 0,
      )
    )
      throw new BadRequestException(
        'Quotation quantities and prices must be valid non-negative amounts',
      );
    if (
      !Number.isFinite(tax) ||
      tax < 0 ||
      !Number.isFinite(discount) ||
      discount < 0
    )
      throw new BadRequestException(
        'Tax and discount must be non-negative amounts',
      );
    const subtotal = items.reduce(
      (sum, item) => sum + item.quantity * item.price,
      0,
    );
    const totalAmount = subtotal + tax - discount;
    if (discount > subtotal + tax)
      throw new BadRequestException('Discount cannot exceed subtotal plus tax');
    return { subtotal, totalAmount };
  }

  private async generateQuotationNumber(): Promise<string> {
    const date = new Date();
    const prefix = `QT-${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`;

    const lastQuotation = await this.quotationModel
      .findOne({ quotationNumber: { $regex: `^${prefix}` } })
      .sort({ quotationNumber: -1 })
      .exec();

    let sequence = 1;
    if (lastQuotation) {
      const lastSequence = parseInt(
        lastQuotation.quotationNumber.split('-')[2],
        10,
      );
      sequence = lastSequence + 1;
    }

    return `${prefix}-${String(sequence).padStart(4, '0')}`;
  }

  async create(data: CreateQuotationDto, currentUser: any) {
    const generatedNumber = !data.quotationNumber;

    const currency =
      data.currency || (await this.settings.getSettings()).data.currency;
    const lines = await this.catalog.snapshot(
      data.items,
      currency,
      currentUser,
    );
    // Calculate immutable line snapshots.
    const items = lines.map((item) => ({
      ...item,
      total: item.quantity * item.price,
    }));

    const { subtotal, totalAmount } = this.calculateTotals(
      items,
      data.tax,
      data.discount,
    );

    let quotation: QuotationDocument | undefined;
    let quotationNumber = data.quotationNumber || '';
    for (let attempt = 0; attempt < 3; attempt++) {
      quotationNumber =
        data.quotationNumber || (await this.generateQuotationNumber());
      try {
        quotation = await this.quotationModel.create({
          quotationNumber,
          customerId: new Types.ObjectId(data.customerId),
          validUntil: data.validUntil,
          dealId: data.dealId ? new Types.ObjectId(data.dealId) : undefined,
          items,
          subtotal,
          tax: data.tax || 0,
          discount: data.discount || 0,
          totalAmount,
          createdBy: new Types.ObjectId(currentUser.userId),
          currency,
        });
        break;
      } catch (error: any) {
        if (error?.code !== 11000 || !generatedNumber || attempt === 2)
          throw new ConflictException(
            'Quotation number already exists or could not be reserved',
          );
      }
    }
    if (!quotation)
      throw new ConflictException(
        'Could not reserve a unique quotation number. Retry the save.',
      );

    await this.activitiesService.log({
      type: ActivityType.QUOTATION_CREATED,
      userId: new Types.ObjectId(currentUser.userId),
      entityId: quotation._id,
      entityType: 'Quotation',
      metadata: { quotationNumber, totalAmount },
    });

    return {
      success: true,
      message: 'Quotation created successfully',
      data: quotation,
    };
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 10,
      status,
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
      filter.createdBy = {
        $in: allowedIds.map((id: string) => new Types.ObjectId(id)),
      };
    } else if (currentUser) {
      filter.createdBy = new Types.ObjectId(currentUser.userId);
    }

    if (status) filter.status = status;
    if (customerId) filter.customerId = new Types.ObjectId(customerId);
    if (dealId) filter.dealId = new Types.ObjectId(dealId);

    if (search) {
      filter.$or = [
        { quotationNumber: { $regex: literalSearch(search), $options: 'i' } },
        { 'items.name': { $regex: literalSearch(search), $options: 'i' } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.quotationModel
        .find(filter)
        .populate('customerId', 'name email company')
        .populate('dealId', 'title dealNumber stage')
        .populate('createdBy', 'firstName lastName email')
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.quotationModel.countDocuments(filter),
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
    const quotation = await this.quotationModel
      .findById(id)
      .populate('customerId', 'name email company')
      .populate('dealId', 'title dealNumber stage')
      .populate('createdBy', 'firstName lastName email')
      .exec();

    if (!quotation) {
      throw new NotFoundException('Quotation not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner =
        quotation.createdBy?._id?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to this quotation',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const createdById = quotation.createdBy?._id?.toString();

        if (!subordinateIds.includes(createdById)) {
          throw new ForbiddenException(
            'You do not have access to this quotation',
          );
        }
      }
    }

    return {
      success: true,
      data: quotation,
    };
  }

  private async updateRecord(
    id: string,
    data: UpdateQuotationDto,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    await this.findOne(id, currentUser);

    const current = (await this.findOne(id, currentUser)).data;
    if (data.items)
      data = {
        ...data,
        items: await this.catalog.snapshot(
          data.items,
          data.currency || current.currency,
          currentUser,
        ),
      };
    if (
      !data.items &&
      data.currency &&
      data.currency !== current.currency &&
      current.items.some((item) => item.catalogItemId)
    )
      throw new BadRequestException(
        'Select replacement catalog items when changing document currency',
      );
    const updateData: any = { updatedAt: new Date() };

    if (data.customerId)
      updateData.customerId = new Types.ObjectId(data.customerId);
    if (data.dealId) updateData.dealId = new Types.ObjectId(data.dealId);
    if (data.currency) updateData.currency = data.currency;
    if (data.notes !== undefined) updateData.notes = data.notes;
    if (data.currency) updateData.currency = data.currency;

    // Recalculate if items/tax/discount changed
    if (data.items || data.tax !== undefined || data.discount !== undefined) {
      const existing = await this.quotationModel.findById(id);
      const items = data.items
        ? data.items.map((item: any) => ({
            ...item,
            total: item.quantity * item.price,
          }))
        : existing?.items;

      const tax = data.tax !== undefined ? data.tax : existing?.tax;
      const discount =
        data.discount !== undefined ? data.discount : existing?.discount;

      const { subtotal, totalAmount } = this.calculateTotals(
        items,
        tax,
        discount,
      );
      updateData.items = items;
      updateData.subtotal = subtotal;
      updateData.tax = tax;
      updateData.discount = discount;
      updateData.totalAmount = totalAmount;
    }

    const quotation = await this.quotationModel
      .findByIdAndUpdate(id, updateData, { returnDocument: 'after' })
      .populate('customerId', 'name email company');

    if (!quotation) {
      throw new NotFoundException('Quotation not found');
    }

    await this.activitiesService.log({
      type: ActivityType.QUOTATION_UPDATED,
      userId: new Types.ObjectId(userId),
      entityId: quotation._id,
      entityType: 'Quotation',
      metadata: { quotationNumber: quotation.quotationNumber },
    });

    return {
      success: true,
      message: 'Quotation updated successfully',
      data: quotation,
    };
  }

  private async updateStatusRecord(
    id: string,
    status: QuotationStatus,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    await this.findOne(id, currentUser);

    const quotation = await this.quotationModel.findByIdAndUpdate(
      id,
      { status, updatedAt: new Date() },
      { returnDocument: 'after' },
    );

    if (!quotation) {
      throw new NotFoundException('Quotation not found');
    }

    return {
      success: true,
      message: `Quotation status updated to ${status}`,
      data: quotation,
    };
  }

  private async deleteRecord(id: string, userId: string, currentUser?: any) {
    const quotation = await this.quotationModel.findById(id);

    if (!quotation) {
      throw new NotFoundException('Quotation not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner = quotation.createdBy?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to delete this quotation',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const createdById = quotation.createdBy?.toString();

        if (!subordinateIds.includes(createdById)) {
          throw new ForbiddenException(
            'You do not have access to delete this quotation',
          );
        }
      }
    }

    await this.quotationModel.findByIdAndDelete(id);

    await this.activitiesService.log({
      type: ActivityType.QUOTATION_DELETED,
      userId: new Types.ObjectId(userId),
      entityId: quotation._id,
      entityType: 'Quotation',
      metadata: { quotationNumber: quotation.quotationNumber },
    });

    return {
      success: true,
      message: 'Quotation deleted successfully',
    };
  }

  // Get quotations for a specific customer
  async findByCustomer(customerId: string, currentUser?: any) {
    return this.findAll({ customerId, limit: 100 }, currentUser);
  }

  // Get quotations for a specific deal
  async findByDeal(dealId: string, currentUser?: any) {
    return this.findAll({ dealId, limit: 100 }, currentUser);
  }
}
