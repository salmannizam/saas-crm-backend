import { getTenantContext } from '../common/tenancy/tenant-context';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';

import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';

import { AuditLog, AuditLogDocument } from './schemas/audit-log.schema';

@Injectable()
export class AuditLogsService {
  constructor(
    @InjectModel(AuditLog.name)
    private auditLogModel: Model<AuditLogDocument>,
  ) {}

  async create(data: any, session?: ClientSession) {
    const [record] = await this.auditLogModel.create(
      [data],
      session ? { session } : {},
    );
    return record;
  }

  /** Domain writes and their safe audit commit together; no request bodies or credentials are stored. */
  async mutate<T>(
    model: Model<any>,
    id: string,
    userId: string,
    module: string,
    entityType: string,
    action: string,
    work: () => Promise<T>,
    participatesInTransaction = false,
  ): Promise<T> {
    const context = getTenantContext();
    if (
      !context?.tenantId ||
      !Types.ObjectId.isValid(userId || '') ||
      (context.actorId && context.actorId !== String(userId))
    )
      throw new ForbiddenException(
        'An authenticated company actor is required',
      );
    if (!Types.ObjectId.isValid(id))
      throw new NotFoundException('Record not found');
    const mutation = async () => {
      // Serialize audited changes to one record; competing transactions retry from a fresh snapshot.
      const locked = await model.updateOne(
        { _id: id },
        { $inc: { __v: 1 } },
        { timestamps: false },
      );
      if (!locked.matchedCount) throw new NotFoundException('Record not found');
      const before = await model.findById(id).lean();
      if (!before) throw new NotFoundException('Record not found');
      const result = await work();
      const after =
        action === 'DELETE' ? undefined : await model.findById(id).lean();
      const ignored = new Set([
        '_id',
        'tenantId',
        'createdAt',
        'updatedAt',
        '__v',
        'mergeRevision',
      ]);
      const changedFields = Object.keys({ ...before, ...after }).filter(
        (key) =>
          !ignored.has(key) &&
          JSON.stringify(before[key]) !== JSON.stringify(after?.[key]),
      );
      const safeFields = [
        'assignedTo',
        'ownerId',
        'createdBy',
        'officeId',
        'customerId',
        'quotationId',
        'leadId',
        'dealId',
        'status',
        'stage',
        'priority',
        'type',
        'isActive',
        'completedAt',
        'reminderAt',
        'amount',
        'paidAmount',
        'balanceDue',
        'currency',
        'probability',
        'value',
        'dueDate',
        'paidAt',
        'invoiceNumber',
        'dealNumber',
        'subtotal',
        'totalAmount',
        'tax',
        'discount',
        'quotationNumber',
        'price',
        'kind',
        'communicationPreferences',
      ];
      const project = (value: any) =>
        value
          ? Object.fromEntries(
              safeFields
                .filter((key) => value[key] !== undefined)
                .map((key) => [
                  key,
                  key === 'communicationPreferences'
                    ? {
                        email: value[key].email,
                        sms: value[key].sms,
                        whatsapp: value[key].whatsapp,
                        phone: value[key].phone,
                        marketingConsent: value[key].marketingConsent,
                        updatedAt: value[key].updatedAt,
                        updatedBy: value[key].updatedBy,
                      }
                    : value[key],
                ]),
            )
          : undefined;
      await this.create({
        userId: new Types.ObjectId(userId),
        module,
        entityType,
        entityId: new Types.ObjectId(id),
        action,
        before: project(before),
        after: project(after),
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
        metadata: { changedFields, valuesRedacted: true },
      });
      return result;
    };
    return participatesInTransaction
      ? mutation()
      : model.db.transaction(mutation);
  }

  /** Call only inside the configuration mutation transaction. Inputs are projected before storage. */
  async configurationChange(
    userId: string,
    entityType: 'CompanySettings' | 'WorkspaceCustomization',
    before: any,
    after: any,
  ) {
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId || !Types.ObjectId.isValid(userId))
      throw new ForbiddenException(
        'An authenticated company actor is required for configuration changes',
      );
    const keys =
      entityType === 'CompanySettings'
        ? [
            'companyName',
            'logo',
            'currency',
            'timezone',
            'dateFormat',
            'theme',
            'modules',
            'preferences',
            'smtp',
            'storage',
          ]
        : [
            'businessType',
            'labels',
            'fields',
            'leadStatuses',
            'dealStages',
            'hiddenModules',
          ];
    const changedFields = keys.filter(
      (key) => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]),
    );
    if (!changedFields.length) return;
    const project = (value: any) => {
      if (entityType === 'CompanySettings') {
        return {
          currency: value?.currency,
          timezone: value?.timezone,
          dateFormat: value?.dateFormat,
          theme: value?.theme,
          modules: value?.modules,
        };
      }
      return {
        businessType: value?.businessType,
        revision: value?.revision ?? 0,
        hiddenModules: value?.hiddenModules,
        fields: Object.fromEntries(
          ['leads', 'customers', 'contacts', 'deals'].map((entity) => [
            entity,
            (value?.fields?.[entity] || []).map((field: any) => ({
              key: field.key,
              type: field.type,
              visible: field.visible,
              required: field.required,
              searchable: field.searchable,
              order: field.order,
              hasDefault: field.defaultValue !== undefined,
            })),
          ]),
        ),
        leadStatuses: (value?.leadStatuses || []).map((item: any) => ({
          key: item.key,
          outcome: item.outcome,
        })),
        dealStages: (value?.dealStages || []).map((item: any) => ({
          key: item.key,
          outcome: item.outcome,
        })),
      };
    };
    await this.create({
      tenantId: new Types.ObjectId(tenantId),
      userId: new Types.ObjectId(userId),
      action: 'UPDATE',
      module: 'SETTINGS',
      entityType,
      entityId: new Types.ObjectId(tenantId),
      before: project(before),
      after: project(after),
      metadata: { changedFields, valuesRedacted: true },
    });
  }

  async findAll(filters?: any, page = 1, limit = 50) {
    const [items, total] = await Promise.all([
      this.auditLogModel
        .find(filters || {})
        .populate('userId', 'firstName lastName')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.auditLogModel.countDocuments(filters || {}),
    ]);
    return {
      success: true,
      data: {
        items: items.map((item: any) => ({
          ...item,
          userName:
            item.userId && typeof item.userId === 'object'
              ? [item.userId.firstName, item.userId.lastName]
                  .filter(Boolean)
                  .join(' ') || 'Unknown actor'
              : 'Unknown actor',
          description: `${item.entityType || item.module} ${String(item.action).toLowerCase()}${Array.isArray(item.metadata?.changedFields) ? ': ' + item.metadata.changedFields.join(', ') : ''}`,
        })),
        meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
      },
    };
  }

  async findOne(id: string) {
    const log = await this.auditLogModel.findById(id);

    if (!log) {
      throw new NotFoundException('Audit log not found');
    }

    return { success: true, data: log };
  }
}
