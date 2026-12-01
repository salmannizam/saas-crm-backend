import {
  recordPreferences,
  preferencesAfterIdentityChange,
  mergePreferences,
} from '../common/communication-preferences';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { hasCompanyRecordAccess } from '../common/security/record-access';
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
import { Contact, ContactDocument } from './schemas/contact.schema';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';
import { UsersService } from '../users/users.service';
import { CustomersService } from '../customers/customers.service';
import { ActivitiesService } from '../activities/activities.service';
import { ActivityType } from 'src/activities/schemas/activity.schema';
import { WorkspaceCustomizationService } from '../customization/workspace-customization';
import { getTenantContext } from '../common/tenancy/tenant-context';
import { runWithTenant } from '../common/tenancy/tenant-context';
import { Activity } from '../activities/schemas/activity.schema';
import { Note } from '../notes/schemas/note.schema';
import { Comment } from '../comments/schemas/comment.schema';
import { File } from '../files/schemas/file.schema';
import { FollowUp } from '../follow-ups/schemas/follow-up.schema';

@Injectable()
export class ContactsService {
  constructor(
    @InjectModel(Contact.name)
    private contactModel: Model<ContactDocument>,
    private usersService: UsersService,
    private customersService: CustomersService,
    private activitiesService: ActivitiesService,
    private customization: WorkspaceCustomizationService,
    private businessAudit: AuditLogsService,
    @InjectModel(Activity.name) private activityModel: Model<any>,
    @InjectModel(Note.name) private noteModel: Model<any>,
    @InjectModel(Comment.name) private commentModel: Model<any>,
    @InjectModel(File.name) private fileModel: Model<any>,
    @InjectModel(FollowUp.name) private followUpModel: Model<any>,
  ) {}

  async findDuplicates(currentUser: any) {
    const result = await this.findAll({ page: 1, limit: 5000 }, currentUser);
    const groups = new Map<string, any>();
    for (const item of result.data.items) {
      if (item.isActive === false || item.mergedIntoContactId) continue;
      const customer = item.customerId as any;
      const customerId = String(customer?._id || customer);
      for (const [type, raw] of [
        ['email', item.email],
        ['phone', item.phone],
      ] as const) {
        const value = String(raw || '')
          .trim()
          .toLowerCase();
        if (!value || (type === 'phone' && value.replace(/\D/g, '').length < 7))
          continue;
        const key = `${customerId}:${type}:${value}`;
        const group = groups.get(key) || {
          type,
          value,
          customerId,
          records: [],
        };
        group.records.push(item);
        groups.set(key, group);
      }
    }
    return {
      success: true,
      data: [...groups.values()].filter((group) => group.records.length > 1),
    };
  }

  async mergeContacts(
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
        'Choose one primary contact and valid duplicates',
      );
    masterId = new Types.ObjectId(masterId).toHexString();
    const ids = [
      ...new Set(
        duplicateIds.map((id) => new Types.ObjectId(id).toHexString()),
      ),
    ];
    if (!ids.length || ids.length > 20 || ids.includes(masterId))
      throw new BadRequestException(
        'Choose one primary contact and 1 to 20 duplicates',
      );
    const context = getTenantContext();
    if (!context?.tenantId || !currentUser?.userId)
      throw new ForbiddenException('Company and user context are required');
    const selected = [masterId, ...ids];
    return this.contactModel.db.transaction(async (session) => {
      const records = [];
      for (const id of selected)
        records.push((await this.findOne(id, currentUser)).data);
      const [master, ...duplicates] = records;
      if (records.some((item) => item.mergedIntoContactId))
        throw new ConflictException(
          'A selected contact has already been merged',
        );
      if (records.some((item) => item.isActive === false))
        throw new ConflictException('Archived contacts cannot be merged');
      const masterCustomer = master.customerId as any;
      const masterCustomerId = String(masterCustomer?._id || masterCustomer);
      if (
        duplicates.some(
          (item) =>
            String((item.customerId as any)?._id || item.customerId) !==
            masterCustomerId,
        )
      )
        throw new ConflictException(
          'Contacts must belong to the same customer to be merged',
        );
      if (
        duplicates.some(
          (item) =>
            String((item.customerId as any)?.officeId || '') !==
            String(masterCustomer?.officeId || ''),
        )
      )
        throw new ConflictException(
          'Contacts from different offices cannot be merged',
        );

      for (const id of [...selected].sort()) {
        const claim = await this.contactModel.updateOne(
          {
            _id: id,
            mergedIntoContactId: { $exists: false },
            isActive: { $ne: false },
          },
          { $inc: { mergeRevision: 1 } },
          { session, timestamps: false },
        );
        if (claim.matchedCount !== 1)
          throw new ConflictException(
            'A selected contact is no longer available for merging',
          );
      }

      const changes: Record<string, unknown> = {};
      for (const field of ['lastName', 'phone', 'designation'] as const) {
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
        'contacts',
        mergedFields,
        mergedFields,
        true,
      );
      changes.communicationPreferences = mergePreferences(
        records,
        currentUser.userId,
        'Contact',
      );
      if (!master.isPrimary && duplicates.some((item) => item.isPrimary))
        changes.isPrimary = true;

      const duplicateObjectIds = ids.map((id) => new Types.ObjectId(id));
      const counts: Record<string, number> = {};
      await runWithTenant({ ...context, allOffices: true }, async () => {
        for (const [name, model] of [
          ['followUps', this.followUpModel],
          ['activities', this.activityModel],
          ['notes', this.noteModel],
          ['comments', this.commentModel],
          ['files', this.fileModel],
        ] as const) {
          const result = await model.updateMany(
            {
              entityType: { $in: ['CONTACT', 'Contact'] },
              entityId: { $in: duplicateObjectIds },
            },
            {
              $set: {
                entityId: master._id,
                entityType: name === 'activities' ? 'Contact' : 'CONTACT',
              },
            },
            { session },
          );
          counts[name] = result.modifiedCount;
        }
      });
      await this.contactModel.updateMany(
        { _id: { $in: duplicateObjectIds } },
        { $set: { isActive: false, mergedIntoContactId: master._id } },
        { session },
      );
      await this.contactModel.updateOne(
        { _id: master._id },
        { $set: changes },
        { session, runValidators: true },
      );
      await this.businessAudit.create(
        {
          userId: new Types.ObjectId(currentUser.userId),
          action: 'MERGE',
          module: 'CONTACTS',
          entityId: master._id,
          entityType: 'Contact',
          metadata: {
            duplicateIds: ids,
            movedReferences: counts,
            changedFields: Object.keys(changes),
            valuesRedacted: true,
            accountId: currentUser.accountId,
          },
          before: { contactIds: selected },
          after: { primaryContactId: masterId, archivedContactIds: ids },
        },
        session,
      );
      return {
        success: true,
        data: {
          primaryContactId: masterId,
          archivedContactIds: ids,
          movedReferences: counts,
        },
      };
    });
  }

  async exportCsv(currentUser: any, query: any = {}) {
    const result = await this.findAll(
      { ...query, page: 1, limit: 5000 },
      currentUser,
    );
    return this.customization.toCsv('contacts', result.data.items);
  }

  async create(data: CreateContactDto, currentUser: any) {
    const customFields = await this.customization.validateValues(
      'contacts',
      data.customFields,
      {},
      true,
    );
    // Verify customer exists and user has access
    await this.customersService.findOne(data.customerId, {
      userId: currentUser.userId,
      permissions: currentUser.permissions,
      canViewHierarchy: currentUser.canViewHierarchy,
    });

    // Check if contact with same email already exists for this customer
    const existing = await this.contactModel.findOne({
      customerId: new Types.ObjectId(data.customerId),
      email: data.email.toLowerCase(),
    });

    if (existing) {
      throw new BadRequestException(
        'Contact with this email already exists for this customer',
      );
    }

    // If this is primary, unset other primary contacts for this customer
    if (data.isPrimary) {
      await this.contactModel.updateMany(
        { customerId: new Types.ObjectId(data.customerId), isPrimary: true },
        { isPrimary: false },
      );
    }

    const contact = await this.contactModel.create({
      ...data,
      communicationPreferences: recordPreferences(
        data.communicationPreferences,
        currentUser.userId,
      ),
      customFields,
      customerId: new Types.ObjectId(data.customerId),
      createdBy: new Types.ObjectId(currentUser.userId),
      email: data.email.toLowerCase(),
    });

    await this.activitiesService.log({
      type: ActivityType.CONTACT_CREATED, // Or create a CONTACT_CREATED type
      userId: new Types.ObjectId(currentUser.userId),
      entityId: contact._id,
      entityType: 'Contact',
      metadata: { customerId: data.customerId, email: contact.email },
    });

    return {
      success: true,
      message: 'Contact created successfully',
      data: contact,
    };
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 20,
      customerId,
      search,
      isPrimary,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;
    const sortField = [
      'firstName',
      'lastName',
      'email',
      'phone',
      'designation',
      'isPrimary',
      'createdAt',
      'updatedAt',
    ].includes(sortBy)
      ? sortBy
      : 'createdAt';

    const filter: any = {
      isActive: { $ne: false },
      mergedIntoContactId: { $exists: false },
    };
    const customization = await this.customization.get();
    Object.assign(
      filter,
      this.customization.customFieldFilters(customization, 'contacts', query),
    );

    // If customerId provided, filter by it (check access to customer first)
    if (customerId) {
      await this.customersService.findOne(customerId, currentUser);
      filter.customerId = new Types.ObjectId(customerId);
    }

    // Contacts follow the customer's record scope, regardless of their author.
    if (!hasCompanyRecordAccess(currentUser)) {
      const accessibleIds =
        await this.customersService.accessibleCustomerIds(currentUser);
      filter.customerId = customerId
        ? new Types.ObjectId(customerId)
        : { $in: accessibleIds };
    }

    if (isPrimary !== undefined)
      filter.isPrimary = isPrimary === 'true' || isPrimary === true;

    if (search) {
      const searchFilter: any = {
        $or: [
          { firstName: { $regex: literalSearch(search), $options: 'i' } },
          { lastName: { $regex: literalSearch(search), $options: 'i' } },
          { email: { $regex: literalSearch(search), $options: 'i' } },
          { designation: { $regex: literalSearch(search), $options: 'i' } },
        ],
      };
      searchFilter.$or.push(
        ...this.customization.searchClauses(customization, 'contacts', search),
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
      this.contactModel
        .find(filter)
        .populate('customerId', 'name email company')
        .populate('createdBy', 'firstName lastName email')
        .sort({ [sortField]: sortOrder === 'asc' ? 1 : -1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.contactModel.countDocuments(filter),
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
    const contact = await this.contactModel
      .findById(id)
      .populate('customerId', 'name email company ownerId createdBy officeId')
      .populate('createdBy', 'firstName lastName email')
      .exec();

    if (!contact) {
      throw new NotFoundException('Contact not found');
    }
    if (contact.mergedIntoContactId || contact.isActive === false)
      throw new ConflictException('This contact was archived after a merge');

    // Check access via customer
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const customer = contact.customerId as any;
      const customerOwnerId =
        customer?.ownerId?._id?.toString() || customer?.ownerId?.toString();
      const customerCreatedBy =
        customer?.createdBy?._id?.toString() || customer?.createdBy?.toString();

      const isOwner =
        customerOwnerId === currentUser.userId ||
        customerCreatedBy === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException('You do not have access to this contact');
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        if (
          !subordinateIds.includes(customerOwnerId) &&
          !subordinateIds.includes(customerCreatedBy)
        ) {
          throw new ForbiddenException(
            'You do not have access to this contact',
          );
        }
      }
    }

    return {
      success: true,
      data: contact,
    };
  }

  async update(
    id: string,
    data: UpdateContactDto,
    userId: string,
    currentUser?: any,
  ) {
    return this.businessAudit.mutate(
      this.contactModel,
      id,
      userId,
      'CONTACTS',
      'Contact',
      'UPDATE',
      () => this.updateRecord(id, data, userId, currentUser),
    );
  }

  private async updateRecord(
    id: string,
    data: UpdateContactDto,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    const previous = (await this.findOne(id, currentUser)).data;
    const updateData: any = { ...data };
    const preferences = preferencesAfterIdentityChange(data, previous, userId);
    if (preferences) updateData.communicationPreferences = preferences;
    if (data.customFields !== undefined)
      updateData.customFields = await this.customization.validateValues(
        'contacts',
        data.customFields,
        previous.customFields || {},
      );

    updateData.updatedAt = new Date();
    if (data.customerId) {
      await this.customersService.findOne(data.customerId, currentUser);
      updateData.customerId = new Types.ObjectId(data.customerId);
    }
    if (data.email) updateData.email = data.email.toLowerCase();

    // If setting as primary, unset others
    if (data.isPrimary) {
      const contact = await this.contactModel.findById(id);
      if (contact) {
        await this.contactModel.updateMany(
          {
            customerId: contact.customerId,
            isPrimary: true,
            _id: { $ne: new Types.ObjectId(id) },
          },
          { isPrimary: false },
        );
      }
    }

    const updated = await this.contactModel
      .findByIdAndUpdate(id, updateData, { returnDocument: 'after' })
      .populate('customerId', 'name email company');

    if (!updated) {
      throw new NotFoundException('Contact not found');
    }

    return {
      success: true,
      message: 'Contact updated successfully',
      data: updated,
    };
  }

  async delete(id: string, userId: string, currentUser?: any) {
    const contact = await this.contactModel.findById(id);

    if (!contact) {
      throw new NotFoundException('Contact not found');
    }

    // Check access via customer
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      // Get customer to check ownership
      await this.customersService.findOne(
        contact.customerId.toString(),
        currentUser,
      );
    }

    await this.contactModel.findByIdAndDelete(id);

    return {
      success: true,
      message: 'Contact deleted successfully',
    };
  }

  // Get all contacts for a specific customer
  async findByCustomer(customerId: string, currentUser?: any) {
    // Verify customer access first
    await this.customersService.findOne(customerId, currentUser);

    const contacts = await this.contactModel
      .find({
        customerId: new Types.ObjectId(customerId),
        isActive: { $ne: false },
        mergedIntoContactId: { $exists: false },
      })
      .populate('createdBy', 'firstName lastName email')
      .sort({ isPrimary: -1, createdAt: -1 })
      .exec();

    return {
      success: true,
      data: contacts,
    };
  }
}
