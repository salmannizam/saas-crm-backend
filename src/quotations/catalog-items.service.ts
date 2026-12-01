import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  CatalogItem,
  CatalogItemDocument,
} from './schemas/catalog-item.schema';
import {
  CreateCatalogItemDto,
  UpdateCatalogItemDto,
} from './dto/catalog-item.dto';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { literalSearch } from '../common/security/query-safety.pipe';
import { getTenantContext } from '../common/tenancy/tenant-context';
import { PERMISSIONS } from '../common/constants/permissions';
@Injectable()
export class CatalogItemsService {
  constructor(
    @InjectModel(CatalogItem.name) private items: Model<CatalogItemDocument>,
    private audits: AuditLogsService,
  ) {}
  async list(query: any) {
    const filter: any = {};
    if (query.active !== undefined) {
      if (!['true', 'false'].includes(String(query.active)))
        throw new BadRequestException('Invalid active filter');
      filter.isActive = query.active === 'true';
    }
    if (query.search)
      filter.$or = ['name', 'sku', 'category'].map((key) => ({
        [key]: { $regex: literalSearch(query.search), $options: 'i' },
      }));
    const page = Number(query.page || 1),
      limit = Number(query.limit || 20);
    const items = await this.items
      .find(filter)
      .sort({ name: 1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    const total = await this.items.countDocuments(filter);
    return {
      success: true,
      data: {
        items,
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      },
    };
  }
  async create(data: CreateCatalogItemDto, actor: any) {
    try {
      return await this.items.db.transaction(async () => {
        const item = await this.items.create(data);
        const scope = getTenantContext();
        await this.audits.create({
          userId: actor.userId,
          module: 'QUOTATIONS',
          action: 'CREATE',
          entityType: 'CatalogItem',
          entityId: item._id,
          ipAddress: scope?.ipAddress,
          userAgent: scope?.userAgent,
          after: {
            currency: item.currency,
            price: item.price,
            isActive: item.isActive,
            kind: item.kind,
          },
          metadata: { changedFields: ['catalogItem'], valuesRedacted: true },
        });
        return { success: true, data: item };
      });
    } catch (error) {
      if ((error as any)?.code === 11000)
        throw new ConflictException(
          'This company already has an item with that SKU',
        );
      throw error;
    }
  }
  async update(id: string, data: UpdateCatalogItemDto, actor: any) {
    try {
      return await this.audits.mutate(
        this.items,
        id,
        actor.userId,
        'QUOTATIONS',
        'CatalogItem',
        'UPDATE',
        async () => {
          const { expectedUpdatedAt, ...values } = data;
          const item = await this.items.findOneAndUpdate(
            { _id: id, updatedAt: new Date(expectedUpdatedAt) },
            { $set: values },
            { returnDocument: 'after', runValidators: true },
          );
          if (!item)
            throw new ConflictException(
              'Catalog item changed; reload before saving',
            );
          return { success: true, data: item };
        },
      );
    } catch (error) {
      if ((error as any)?.code === 11000)
        throw new ConflictException(
          'This company already has an item with that SKU',
        );
      throw error;
    }
  }
  async snapshot(lines: any[], currency: string, actor: any) {
    const result: any[] = [];
    for (const line of lines) {
      if (!line.catalogItemId) {
        result.push(line);
        continue;
      }
      if (!actor?.permissions?.includes(PERMISSIONS.QUOTATION_CATALOG_VIEW))
        throw new ForbiddenException('Catalog view permission is required');
      if (!Types.ObjectId.isValid(line.catalogItemId))
        throw new NotFoundException('Catalog item not found');
      const item: any = await this.items.findById(line.catalogItemId).lean();
      if (!item || !item.isActive)
        throw new NotFoundException('Active catalog item not found');
      if (item.currency !== currency)
        throw new BadRequestException(
          'Catalog item currency must match the quotation currency',
        );
      if (
        !line.catalogUpdatedAt ||
        new Date(line.catalogUpdatedAt).getTime() !==
          new Date(item.updatedAt).getTime()
      )
        throw new ConflictException(
          'Catalog price or details changed; select the item again',
        );
      result.push({
        name: item.name,
        price: item.price,
        quantity: line.quantity,
        catalogItemId: item._id,
        catalogUpdatedAt: item.updatedAt,
        sku: item.sku,
        unit: item.unit,
        kind: item.kind,
      });
    }
    return result;
  }
}
