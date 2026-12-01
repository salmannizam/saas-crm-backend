import {
  recordPreferences,
  mergePreferences,
  preferencesAfterIdentityChange,
} from '../common/communication-preferences';
import { hasCompanyRecordAccess } from '../common/security/record-access';
import { requireContactDetails } from '../common/security/contact-details';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Customer, CustomerDocument } from './schemas/customer.schema';
import { UsersService } from '../users/users.service';
import { WorkspaceCustomizationService } from '../customization/workspace-customization';
import {
  runWithTenant,
  getTenantContext,
} from '../common/tenancy/tenant-context';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Contact } from '../contacts/schemas/contact.schema';
import { Deal } from '../deals/schemas/deal.schema';
import { Task } from '../tasks/schemas/task.schema';
import { Invoice } from '../invoices/schemas/invoice.schema';
import { Quotation } from '../quotations/schemas/quotation.schema';
import { FollowUp } from '../follow-ups/schemas/follow-up.schema';
import { Activity } from '../activities/schemas/activity.schema';
import { Note } from '../notes/schemas/note.schema';
import { Comment } from '../comments/schemas/comment.schema';
import { File } from '../files/schemas/file.schema';

import { ClinicAppointment } from '../industry/schemas/clinic-appointment.schema';
import { BuyerRequirement } from '../industry/schemas/buyer-requirement.schema';
import { SiteVisit } from '../industry/schemas/site-visit.schema';
import { AuditLogsService } from '../audit-logs/audit-logs.service';

@Injectable()
export class CustomersService {
  constructor(
    @InjectModel(Customer.name)
    private customerModel: Model<CustomerDocument>,
    private usersService: UsersService,
    private customization: WorkspaceCustomizationService,
    @InjectModel(Contact.name) private contacts: Model<Contact>,
    @InjectModel(Deal.name) private deals: Model<Deal>,
    @InjectModel(Task.name) private tasks: Model<Task>,
    @InjectModel(Invoice.name) private invoices: Model<Invoice>,
    @InjectModel(Quotation.name) private quotations: Model<Quotation>,
    @InjectModel(FollowUp.name) private followUps: Model<FollowUp>,
    @InjectModel(Activity.name) private activities: Model<Activity>,
    @InjectModel(Note.name) private notes: Model<Note>,
    @InjectModel(Comment.name) private comments: Model<Comment>,
    @InjectModel(File.name) private files: Model<File>,
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(ClinicAppointment.name)
    private appointments: Model<ClinicAppointment>,
    @InjectModel(BuyerRequirement.name)
    private requirements: Model<BuyerRequirement>,
    @InjectModel(SiteVisit.name) private visits: Model<SiteVisit>,
    private auditLogs: AuditLogsService,
  ) {
    this.connection.base.set('transactionAsyncLocalStorage', true);
  }

  async update(id: string, data: any, currentUser?: any) {
    return this.auditLogs.mutate(
      this.customerModel,
      id,
      currentUser?.userId,
      'CUSTOMERS',
      'Customer',
      'UPDATE',
      () => this.updateRecord(id, data, currentUser),
    );
  }

  async delete(id: string, currentUser?: any) {
    return this.auditLogs.mutate(
      this.customerModel,
      id,
      currentUser?.userId,
      'CUSTOMERS',
      'Customer',
      'DELETE',
      () => this.deleteRecord(id, currentUser),
    );
  }

  async exportCsv(currentUser: any, query: any = {}) {
    const result = await this.findAll(
      { ...query, page: 1, limit: 5000 },
      currentUser,
    );
    return this.customization.toCsv('customers', result.data.customers);
  }

  async create(data: any) {
    requireContactDetails(data);
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId || !data.ownerId)
      throw new NotFoundException('Company record owner is unavailable');
    await this.usersService.assertActiveTenantMember(
      String(data.ownerId),
      tenantId,
    );
    const customFields = await this.customization.validateValues(
      'customers',
      data.customFields,
      {},
      true,
    );
    const customer = await this.customerModel.create({
      ...data,
      customFields,
      communicationPreferences: recordPreferences(
        data.communicationPreferences,
        getTenantContext()?.actorId,
      ),
    });
    return customer;
  }

  async findBySourceLeadId(sourceLeadId: string) {
    const customer = await this.customerModel
      .findOne({ sourceLeadId: new Types.ObjectId(sourceLeadId) })
      .exec();
    return customer?.mergedIntoCustomerId
      ? this.customerModel.findById(customer.mergedIntoCustomerId).exec()
      : customer;
  }

  async accessibleCustomerIds(currentUser: any): Promise<Types.ObjectId[]> {
    if (!currentUser?.userId)
      throw new ForbiddenException('User context is required');
    const ids = [
      currentUser.userId,
      ...(currentUser.canViewHierarchy
        ? await this.usersService.getSubordinateIds(currentUser.userId)
        : []),
    ].map((id: string) => new Types.ObjectId(id));
    const filter = hasCompanyRecordAccess(currentUser)
      ? {}
      : {
          $or: [{ ownerId: { $in: ids } }, { createdBy: { $in: ids } }],
        };
    return this.customerModel.distinct('_id', filter).exec();
  }

  async findDuplicates(currentUser: any) {
    const result = await this.findAll({ page: 1, limit: 5000 }, currentUser);
    const customers = result.data.customers.filter(
      (item: any) => item.isActive !== false,
    );
    const groups = new Map<
      string,
      { type: string; value: string; records: any[] }
    >();
    for (const item of customers) {
      const email = String(item.email || '')
        .trim()
        .toLowerCase();
      const phone = String(item.phone || '').replace(/\D/g, '');
      for (const [type, value] of [
        ['email', email],
        ['phone', phone],
      ] as const) {
        if (!value || (type === 'phone' && value.length < 7)) continue;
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

  async mergeCustomers(
    masterId: string,
    duplicateIds: string[],
    currentUser: any,
  ) {
    if (
      !Types.ObjectId.isValid(masterId) ||
      !Array.isArray(duplicateIds) ||
      duplicateIds.some((id) => !Types.ObjectId.isValid(id))
    )
      throw new BadRequestException(
        'Choose one primary customer and 1 to 20 valid duplicates',
      );
    masterId = new Types.ObjectId(masterId).toHexString();
    const ids = [
      ...new Set(
        duplicateIds.map((id) => new Types.ObjectId(id).toHexString()),
      ),
    ];
    if (ids.length < 1 || ids.length > 20 || ids.includes(masterId))
      throw new BadRequestException(
        'Choose one primary customer and 1 to 20 valid duplicates',
      );
    const context = getTenantContext();
    if (!context?.tenantId || !currentUser?.userId)
      throw new ForbiddenException('Company and user context are required');
    const selected = [masterId, ...ids];
    await this.connection.transaction(
      async (session) => {
        // Authorization and state are re-read on every transaction retry.
        const records = [];
        for (const id of selected)
          records.push((await this.findOne(id, currentUser)).data);
        const [master, ...duplicates] = records;
        if (records.some((item) => item.mergedIntoCustomerId))
          throw new ConflictException(
            'A selected customer has already been merged',
          );
        if (master.isActive === false)
          throw new ConflictException('The primary customer must be active');
        if (
          duplicates.some(
            (item) =>
              String((item as any).officeId || '') !==
              String((master as any).officeId || ''),
          )
        )
          throw new ConflictException(
            'Customers from different offices cannot be merged',
          );
        // Shared writes serialize competing merges across API instances.
        for (const id of [...selected].sort()) {
          const claim = await this.customerModel.updateOne(
            { _id: id, mergedIntoCustomerId: { $exists: false } },
            { $inc: { mergeRevision: 1 } },
            { session },
          );
          if (claim.matchedCount !== 1)
            throw new ConflictException(
              'A selected customer is no longer available for merging',
            );
        }
        const updates: Record<string, unknown> = {};
        for (const field of [
          'email',
          'phone',
          'company',
          'industry',
          'address',
          'city',
          'state',
          'country',
          'website',
          'designation',
        ] as const) {
          if (!master[field]) {
            const source = duplicates.find((item) => item[field]);
            if (source) updates[field] = source[field];
          }
        }
        const mergedFields = {
          ...duplicates.reduce(
            (all, item) => ({ ...all, ...(item.customFields || {}) }),
            {},
          ),
          ...(master.customFields || {}),
        };
        updates.communicationPreferences = mergePreferences(
          [master, ...duplicates],
          currentUser.userId,
        );
        updates.customFields = await this.customization.validateValues(
          'customers',
          mergedFields,
          mergedFields,
          true,
        );
        const counts: Record<string, number> = {};
        // After office-scoped customer authorization, move all company links;
        // linked visits may belong to a different office. Ownership stays intact.
        await runWithTenant({ ...context, allOffices: true }, async () => {
          const conversions = await this.customerModel
            .find({
              $or: [
                { _id: { $in: selected } },
                { mergedIntoCustomerId: { $in: selected } },
              ],
              sourceLeadId: { $exists: true },
            })
            .select('sourceLeadId')
            .session(session)
            .lean();
          if (
            new Set(conversions.map((item) => String(item.sourceLeadId))).size >
            1
          )
            throw new ConflictException(
              'Customers converted from different leads cannot be merged because each lead keeps its own conversion record',
            );
          const contacts = await this.contacts
            .find({ customerId: { $in: selected } })
            .select('email')
            .session(session)
            .lean();
          const emails = new Set<string>();
          for (const contact of contacts) {
            if (emails.has(contact.email))
              throw new ConflictException(
                'Selected customers have contacts with the same email. Resolve these contacts before merging',
              );
            emails.add(contact.email);
          }
          const customerIds = ids.map((id) => new Types.ObjectId(id));
          for (const [name, model, key] of [
            ['contacts', this.contacts, 'customerId'],
            ['deals', this.deals, 'customerId'],
            ['tasks', this.tasks, 'customerId'],
            ['invoices', this.invoices, 'customerId'],
            ['quotations', this.quotations, 'customerId'],
            ['appointments', this.appointments, 'patientId'],
            ['buyerRequirements', this.requirements, 'customerId'],
            ['siteVisits', this.visits, 'customerId'],
          ] as const) {
            const result = await (model as Model<any>).updateMany(
              { [key]: { $in: customerIds } },
              { $set: { [key]: master._id } },
              { session },
            );
            counts[name] = result.modifiedCount;
          }
          for (const [name, model, entityType] of [
            ['followUps', this.followUps, 'CUSTOMER'],
            ['activities', this.activities, 'Customer'],
            ['notes', this.notes, 'CUSTOMER'],
            ['comments', this.comments, 'CUSTOMER'],
            ['files', this.files, 'CUSTOMER'],
          ] as const) {
            const result = await (model as Model<any>).updateMany(
              {
                entityType: { $in: ['CUSTOMER', 'Customer'] },
                entityId: { $in: customerIds },
              },
              { $set: { entityId: master._id, entityType } },
              { session },
            );
            counts[name] = result.modifiedCount;
          }
          // Keep unique lead conversions on their original archived records.
          // Flatten prior merge redirects so conversion lookup reaches the live primary.
          await this.customerModel.updateMany(
            { mergedIntoCustomerId: { $in: customerIds } },
            { $set: { mergedIntoCustomerId: master._id } },
            { session },
          );
        });
        await this.customerModel.updateMany(
          { _id: { $in: ids } },
          { $set: { isActive: false, mergedIntoCustomerId: master._id } },
          { session },
        );
        await this.customerModel.updateOne(
          { _id: master._id },
          { $set: updates },
          { session, runValidators: true },
        );
        await this.auditLogs.create(
          {
            userId: currentUser.userId,
            action: 'MERGE',
            module: 'CUSTOMERS',
            entityId: master._id,
            entityType: 'Customer',
            metadata: {
              duplicateIds: ids,
              movedReferences: counts,
              changedFields: Object.keys(updates),
              accountId: currentUser.accountId,
            },
            before: { customerIds: selected },
            after: { primaryCustomerId: masterId, archivedCustomerIds: ids },
          },
          session,
        );
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      },
    );
    return {
      success: true,
      message: `Merged ${ids.length} customer record(s) into the selected primary record`,
      data: await this.findOne(masterId, currentUser),
    };
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 10,
      search,
      ownerId,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;
    const sortField = [
      'name',
      'email',
      'industry',
      'ownerId',
      'createdAt',
      'updatedAt',
    ].includes(sortBy)
      ? sortBy
      : 'createdAt';

    const filter: any = {};
    const customization = await this.customization.get();
    Object.assign(
      filter,
      this.customization.customFieldFilters(customization, 'customers', query),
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

    if (ownerId) filter.ownerId = new Types.ObjectId(ownerId);

    if (search) {
      const searchFilter: any = {
        $or: [
          { name: { $regex: literalSearch(search), $options: 'i' } },
          { email: { $regex: literalSearch(search), $options: 'i' } },
          { company: { $regex: literalSearch(search), $options: 'i' } },
        ],
      };
      searchFilter.$or.push(
        ...this.customization.searchClauses(customization, 'customers', search),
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
      this.customerModel
        .find(filter)
        .populate('ownerId', 'firstName lastName email')
        .populate('sourceLeadId', 'name email status')
        .sort({ [sortField]: sortOrder === 'asc' ? 1 : -1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.customerModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data: {
        customers: data,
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
    const customer = await this.customerModel
      .findById(id)
      .populate('ownerId', 'firstName lastName email')
      .populate('sourceLeadId', 'name email status')
      .exec();

    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner = customer.ownerId?._id?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException('You do not have access to this customer');
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const ownerId = customer.ownerId?._id?.toString();

        if (!subordinateIds.includes(ownerId)) {
          throw new ForbiddenException(
            'You do not have access to this customer',
          );
        }
      }
    }

    return {
      success: true,
      data: customer,
    };
  }

  private async updateRecord(id: string, data: any, currentUser?: any) {
    // Check access
    const previous = (await this.findOne(id, currentUser)).data;
    const preferences = preferencesAfterIdentityChange(
      data,
      previous,
      currentUser?.userId,
    );
    if (preferences) data = { ...data, communicationPreferences: preferences };
    if (previous.mergedIntoCustomerId)
      throw new ConflictException('Merged customers cannot be edited');
    requireContactDetails({
      email: data.email === undefined ? previous.email : data.email,
      phone: data.phone === undefined ? previous.phone : data.phone,
    });
    const updateData = { ...data };
    if (data.customFields !== undefined)
      updateData.customFields = await this.customization.validateValues(
        'customers',
        data.customFields,
        previous.customFields || {},
      );

    const customer = await this.customerModel
      .findOneAndUpdate(
        {
          _id: id,
          mergedIntoCustomerId: { $exists: false },
          ...(!previous.mergeRevision
            ? {
                $or: [
                  { mergeRevision: 0 },
                  { mergeRevision: { $exists: false } },
                ],
              }
            : { mergeRevision: previous.mergeRevision }),
        },
        {
          $set: {
            ...Object.fromEntries(
              Object.entries(updateData).filter(([key]) =>
                [
                  'name',
                  'email',
                  'phone',
                  'company',
                  'address',
                  'city',
                  'state',
                  'country',
                  'website',
                  'designation',
                  'industry',
                  'customFields',
                  'communicationPreferences',
                  'isActive',
                ].includes(key),
              ),
            ),
            updatedAt: new Date(),
          },
          $inc: { mergeRevision: 1 },
        },
        { returnDocument: 'after', runValidators: true },
      )
      .populate('ownerId', 'firstName lastName email');
    if (!customer)
      throw new ConflictException(
        'Customer changed while saving. Reload the record and try again',
      );

    return {
      success: true,
      message: 'Customer updated successfully',
      data: customer,
    };
  }

  private async deleteRecord(id: string, currentUser?: any) {
    const customer = await this.customerModel.findById(id);

    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    if (customer.mergedIntoCustomerId)
      throw new ConflictException(
        'Merged customers are retained for conversion history and cannot be deleted',
      );

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner = customer.ownerId?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to delete this customer',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const ownerId = customer.ownerId?.toString();

        if (!subordinateIds.includes(ownerId)) {
          throw new ForbiddenException(
            'You do not have access to delete this customer',
          );
        }
      }
    }

    const deleted = await this.customerModel.findOneAndDelete({
      _id: id,
      mergedIntoCustomerId: { $exists: false },
      ...(!customer.mergeRevision
        ? { $or: [{ mergeRevision: 0 }, { mergeRevision: { $exists: false } }] }
        : { mergeRevision: customer.mergeRevision }),
    });
    if (!deleted)
      throw new ConflictException(
        'Customer changed while deleting. Reload the record and try again',
      );

    return {
      success: true,
      message: 'Customer deleted successfully',
    };
  }
}
