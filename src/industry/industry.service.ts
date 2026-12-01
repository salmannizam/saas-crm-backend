import { Tenant } from '../tenants/schemas/tenant.schema';
import { hasCompanyRecordAccess } from '../common/security/record-access';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import {
  BookingLock,
  BookingLockDocument,
} from './schemas/booking-lock.schema';
import { WorkspaceCustomizationService } from '../customization/workspace-customization';
import { CustomersService } from '../customers/customers.service';
import { UsersService } from '../users/users.service';
import {
  ClinicAvailability,
  ClinicAvailabilityDocument,
} from './schemas/clinic-availability.schema';
import {
  ClinicAppointment,
  ClinicAppointmentDocument,
} from './schemas/clinic-appointment.schema';
import { Property, PropertyDocument } from './schemas/property.schema';
import {
  BuyerRequirement,
  BuyerRequirementDocument,
} from './schemas/buyer-requirement.schema';
import { SiteVisit, SiteVisitDocument } from './schemas/site-visit.schema';
import {
  BuyerRequirementDto,
  UpdateBuyerRequirementDto,
  UpdatePropertyDto,
  RescheduleSiteVisitDto,
  CreatePropertyDto,
  SiteVisitDto,
} from './dto/property.dto';
import {
  CreateClinicAppointmentDto,
  RepairAppointmentFollowUpDto,
} from './dto/clinic-appointment.dto';
import { TasksService } from '../tasks/tasks.service';
import { TaskStatus, TaskType } from '../tasks/schemas/task.schema';
import { ActivitiesService } from '../activities/activities.service';
import { ActivityType } from '../activities/schemas/activity.schema';
import {
  getTenantContext,
  runWithTenant,
} from '../common/tenancy/tenant-context';

@Injectable()
export class IndustryService {
  constructor(
    @InjectModel(ClinicAvailability.name)
    private readonly availability: Model<ClinicAvailabilityDocument>,
    @InjectModel(ClinicAppointment.name)
    private readonly appointments: Model<ClinicAppointmentDocument>,
    @InjectModel(Property.name)
    private readonly properties: Model<PropertyDocument>,
    @InjectModel(BuyerRequirement.name)
    private readonly requirements: Model<BuyerRequirementDocument>,
    @InjectModel(SiteVisit.name)
    private readonly visits: Model<SiteVisitDocument>,
    private readonly customization: WorkspaceCustomizationService,
    private readonly customers: CustomersService,
    private readonly users: UsersService,
    private readonly tasks: TasksService,
    private readonly activities: ActivitiesService,
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(BookingLock.name)
    private readonly bookingLocks: Model<BookingLockDocument>,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
  ) {
    this.connection.base.set('transactionAsyncLocalStorage', true);
  }

  async setAvailability(input: any, user: any) {
    await this.requireBusiness('clinic');
    if (
      !Number.isInteger(input.dayOfWeek) ||
      input.dayOfWeek < 0 ||
      input.dayOfWeek > 6 ||
      !this.validTime(input.startTime) ||
      !this.validTime(input.endTime) ||
      input.startTime >= input.endTime
    )
      throw new BadRequestException(
        'Choose a weekday and a valid start/end time',
      );
    this.validateTimeZone(input.timeZone);
    const practitionerId = input.practitionerId || user.userId;
    await this.assertOwnerAccess(practitionerId, user);
    await this.users.assertActiveTenantMember(practitionerId, user.tenantId);
    const saved = await this.withBookingLocks(
      'clinic',
      [`practitioner:${practitionerId}`],
      () =>
        this.availability
          .findOneAndUpdate(
            {
              practitionerId: new Types.ObjectId(practitionerId),
              dayOfWeek: input.dayOfWeek,
            },
            {
              $set: {
                startTime: input.startTime,
                endTime: input.endTime,
                timeZone: input.timeZone,
                isActive: input.isActive !== false,
              },
            },
            { upsert: true, returnDocument: 'after', runValidators: true },
          )
          .exec(),
    );
    await this.record(
      ActivityType.APPOINTMENT_UPDATED,
      saved._id,
      user.userId,
      'CLINIC_AVAILABILITY',
    );
    return { success: true, data: saved };
  }

  async listPractitioners(user: any) {
    await this.requireBusiness('clinic');
    const result = await this.users.findAll(
      { page: 1, limit: 250, isActive: true },
      user,
    );
    return {
      success: true,
      data: result.items
        .filter(
          (item: any) => item.isActive && item.membershipStatus === 'active',
        )
        .map((item: any) => ({
          _id: item._id,
          firstName: item.firstName,
          lastName: item.lastName,
        })),
    };
  }

  async getAvailability(practitionerId: string, user: any) {
    await this.requireBusiness('clinic');
    if (!Types.ObjectId.isValid(practitionerId))
      throw new NotFoundException('Practitioner not found');
    await this.users.assertActiveTenantMember(practitionerId, user.tenantId);
    if (
      !hasCompanyRecordAccess(user) &&
      !(await this.visibleUserIds(user)).includes(practitionerId)
    )
      throw new ForbiddenException(
        'You cannot view this practitioner’s availability',
      );
    return {
      success: true,
      data: await this.availability
        .find({ practitionerId: new Types.ObjectId(practitionerId) })
        .sort({ dayOfWeek: 1 })
        .lean()
        .exec(),
    };
  }

  async listAppointments(query: any, user: any) {
    await this.requireBusiness('clinic');
    const filter: any = {};
    if (!hasCompanyRecordAccess(user))
      filter.practitionerId = user.canViewHierarchy
        ? {
            $in: (await this.visibleUserIds(user)).map(
              (id) => new Types.ObjectId(id),
            ),
          }
        : new Types.ObjectId(user.userId);
    if (query.practitionerId) {
      if (!Types.ObjectId.isValid(query.practitionerId))
        throw new BadRequestException('Invalid practitioner');
      if (
        !hasCompanyRecordAccess(user) &&
        !(await this.visibleUserIds(user)).includes(query.practitionerId)
      )
        throw new ForbiddenException(
          'You cannot view this practitioner’s appointments',
        );
      filter.practitionerId = new Types.ObjectId(query.practitionerId);
    }
    if (query.patientId) filter.patientId = new Types.ObjectId(query.patientId);
    if (query.status) filter.status = query.status;
    if (query.from || query.to) {
      filter.startsAt = {};
      if (query.from) filter.startsAt.$gte = this.date(query.from);
      if (query.to) filter.startsAt.$lt = this.date(query.to);
    }
    const rows = await this.appointments
      .find(filter)
      .populate('patientId', 'name phone email')
      .populate('practitionerId', 'firstName lastName email')
      .sort({ startsAt: 1 })
      .limit(Math.min(Number(query.limit) || 100, 250))
      .lean()
      .exec();
    return { success: true, data: rows };
  }

  async createAppointment(input: CreateClinicAppointmentDto, user: any) {
    await this.requireBusiness('clinic');
    await this.assertOwnerAccess(input.practitionerId, user);
    const startsAt = this.date(input.startsAt);
    const endsAt = this.date(input.endsAt);
    const timeZone = input.timeZone || 'UTC';
    this.validateTimeZone(timeZone);
    const followUpAt = input.followUpAt
      ? this.date(input.followUpAt)
      : undefined;
    if (followUpAt && followUpAt <= endsAt)
      throw new BadRequestException(
        'Visit follow-up must be after the appointment',
      );
    const appointment = await this.withBookingLocks(
      'clinic',
      [`practitioner:${input.practitionerId}`],
      async () => {
        const patient = (await this.customers.findOne(input.patientId, user))
          .data as any;
        await this.users.assertActiveTenantMember(
          input.practitionerId,
          user.tenantId,
        );
        await this.assertAppointmentSlot(
          input.practitionerId,
          startsAt,
          endsAt,
          timeZone,
        );
        const created = await this.appointments.create({
          ...input,
          officeId: patient.officeId,
          startsAt,
          endsAt,
          timeZone,
          followUpAt,
          patientId: new Types.ObjectId(input.patientId),
          practitionerId: new Types.ObjectId(input.practitionerId),
          createdBy: new Types.ObjectId(user.userId),
        });
        if (followUpAt) {
          const task = await this.tasks.create(
            {
              title: 'Visit follow-up',
              type: TaskType.FOLLOW_UP,
              assignedTo: input.practitionerId,
              customerId: input.patientId,
              officeId: patient.officeId,
              dueDate: followUpAt.toISOString(),
              reminderAt: followUpAt.toISOString(),
            },
            user,
            true,
            true,
          );
          created.followUpTaskId = new Types.ObjectId(task.data._id);
          await created.save();
        }
        await this.record(
          ActivityType.APPOINTMENT_CREATED,
          created._id,
          user.userId,
          'CLINIC_APPOINTMENT',
        );
        return created;
      },
    );
    return { success: true, data: appointment };
  }

  private async followUpRepairState(
    appointment: ClinicAppointmentDocument,
    user: any,
  ) {
    if (
      appointment.status !== 'BOOKED' ||
      !appointment.followUpAt ||
      appointment.followUpAt <= appointment.endsAt
    )
      throw new ConflictException(
        'Only booked appointments with a valid follow-up date can be repaired',
      );
    if (appointment.followUpTaskId) {
      try {
        await this.tasks.findOne(String(appointment.followUpTaskId), user);
      } catch (error) {
        if (error instanceof NotFoundException) return;
        throw error;
      }
      throw new ConflictException(
        'A follow-up task already exists. Review that task instead of replacing it',
      );
    }
  }

  async previewFollowUpRepair(id: string, user: any) {
    await this.requireBusiness('clinic');
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid appointment ID');
    const appointment = await this.appointments.findById(id).exec();
    if (!appointment) throw new NotFoundException('Appointment not found');
    await this.assertOwnerAccess(String(appointment.practitionerId), user);
    await this.followUpRepairState(appointment, user);
    return {
      success: true,
      data: {
        appointmentId: String(appointment._id),
        expectedUpdatedAt: (appointment as any).updatedAt,
        followUpAt: appointment.followUpAt,
        practitionerId: String(appointment.practitionerId),
        warning:
          'A new follow-up task will be created. Review existing tasks for an unlinked historical duplicate before confirming. Existing tasks are never deleted.',
      },
    };
  }

  async repairFollowUp(
    id: string,
    input: RepairAppointmentFollowUpDto,
    user: any,
  ) {
    await this.requireBusiness('clinic');
    if (!input.confirm)
      throw new BadRequestException(
        'Confirm the repair after reviewing the preview',
      );
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid appointment ID');
    const appointment = await this.appointments.findById(id).exec();
    if (!appointment) throw new NotFoundException('Appointment not found');
    await this.assertOwnerAccess(String(appointment.practitionerId), user);
    const repaired = await this.withBookingLocks(
      'clinic',
      [`practitioner:${appointment.practitionerId}`],
      async () => {
        const current = await this.appointments.findById(id).exec();
        if (!current) throw new NotFoundException('Appointment not found');
        await this.assertOwnerAccess(String(current.practitionerId), user);
        this.assertUnchanged(current, input.expectedUpdatedAt);
        await this.followUpRepairState(current, user);
        const task = await this.tasks.create(
          {
            title: 'Visit follow-up',
            type: TaskType.FOLLOW_UP,
            assignedTo: String(current.practitionerId),
            customerId: String(current.patientId),
            officeId: current.officeId,
            dueDate: current.followUpAt!.toISOString(),
            reminderAt: current.followUpAt!.toISOString(),
          },
          user,
          true,
          true,
        );
        current.followUpTaskId = new Types.ObjectId(task.data._id);
        await current.save();
        await this.record(
          ActivityType.APPOINTMENT_UPDATED,
          current._id,
          user.userId,
          'CLINIC_APPOINTMENT',
          { action: 'follow_up_repaired', taskId: String(task.data._id) },
        );
        return current;
      },
    );
    return { success: true, data: repaired };
  }

  async rescheduleAppointment(id: string, input: any, user: any) {
    await this.requireBusiness('clinic');
    const appointment = await this.findAppointment(id, user);
    const startsAt = this.date(input.startsAt);
    const endsAt = this.date(input.endsAt);
    const updated = await this.withBookingLocks(
      'clinic',
      [`practitioner:${appointment.practitionerId}`],
      async () => {
        const current = await this.findAppointment(id, user);
        if (current.status !== 'BOOKED')
          throw new ConflictException(
            'Only booked appointments can be rescheduled',
          );
        const timeZone = input.timeZone || current.timeZone;
        this.validateTimeZone(timeZone);
        await this.assertAppointmentSlot(
          current.practitionerId.toString(),
          startsAt,
          endsAt,
          timeZone,
          id,
        );
        if (current.followUpAt || current.followUpTaskId) {
          if (!current.followUpAt || !current.followUpTaskId)
            throw new ConflictException(
              'Appointment follow-up is incomplete and must be repaired before rescheduling',
            );
          const task = await this.appointmentFollowUp(current, user);
          if ([TaskStatus.DONE, TaskStatus.CANCELLED].includes(task.status))
            throw new ConflictException(
              'The follow-up task is already closed; resolve it before rescheduling',
            );
          const delay = current.followUpAt.getTime() - current.endsAt.getTime();
          const followUpAt = new Date(endsAt.getTime() + delay);
          if (!Number.isFinite(followUpAt.getTime()) || delay <= 0)
            throw new ConflictException(
              'The existing follow-up must be after the appointment',
            );
          await this.tasks.update(
            current.followUpTaskId.toString(),
            {
              dueDate: followUpAt.toISOString(),
              reminderAt: followUpAt.toISOString(),
            },
            user.userId,
            user,
            true,
          );
          current.followUpAt = followUpAt;
        }
        current.startsAt = startsAt;
        current.endsAt = endsAt;
        current.timeZone = timeZone;
        await current.save();
        await this.record(
          ActivityType.APPOINTMENT_UPDATED,
          current._id,
          user.userId,
          'CLINIC_APPOINTMENT',
        );
        return current;
      },
    );
    return { success: true, data: updated };
  }

  private async appointmentFollowUp(
    appointment: ClinicAppointmentDocument,
    user: any,
  ) {
    const task = (
      await this.tasks.findOne(appointment.followUpTaskId!.toString(), user)
    ).data;
    const customerId = (task.customerId as any)?._id || task.customerId;
    if (
      task.type !== TaskType.FOLLOW_UP ||
      String(customerId) !== String(appointment.patientId)
    )
      throw new ConflictException(
        'The linked follow-up no longer matches this appointment',
      );
    return task;
  }

  async changeAppointmentStatus(id: string, status: string, user: any) {
    await this.requireBusiness('clinic');
    if (!['COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(status))
      throw new BadRequestException('Invalid appointment status');
    const appointment = await this.findAppointment(id, user);
    const updated = await this.withBookingLocks(
      'clinic',
      [`practitioner:${appointment.practitionerId}`],
      async () => {
        const current = await this.findAppointment(id, user);
        if (current.status !== 'BOOKED')
          throw new ConflictException('This appointment is already closed');
        if (status === 'CANCELLED' && current.followUpTaskId) {
          const task = await this.appointmentFollowUp(current, user);
          if (![TaskStatus.DONE, TaskStatus.CANCELLED].includes(task.status)) {
            await this.tasks.updateStatus(
              current.followUpTaskId.toString(),
              TaskStatus.CANCELLED,
              user.userId,
              user,
              true,
            );
          }
        }
        current.status = status as any;
        await current.save();
        await this.record(
          status === 'CANCELLED'
            ? ActivityType.APPOINTMENT_CANCELLED
            : ActivityType.APPOINTMENT_UPDATED,
          current._id,
          user.userId,
          'CLINIC_APPOINTMENT',
          { status },
        );
        return current;
      },
    );
    return { success: true, data: updated };
  }

  async createProperty(input: CreatePropertyDto, user: any) {
    await this.requireBusiness('real_estate');
    const ownerId = input.ownerId || user.userId;
    await this.assertOwnerAccess(ownerId, user);
    await this.users.assertActiveTenantMember(ownerId, user.tenantId);
    const property = await this.properties.create({
      ...input,
      currency: input.currency.toUpperCase(),
      ownerId: new Types.ObjectId(ownerId),
      createdBy: new Types.ObjectId(user.userId),
    });
    await this.record(
      ActivityType.PROPERTY_CREATED,
      property._id,
      user.userId,
      'PROPERTY',
    );
    return { success: true, data: property };
  }

  private assertUnchanged(record: any, expectedUpdatedAt: string) {
    if (
      new Date(record.updatedAt).getTime() !==
      this.date(expectedUpdatedAt).getTime()
    )
      throw new ConflictException(
        'This record changed. Reload it before saving your edits',
      );
  }

  async updateProperty(id: string, input: UpdatePropertyDto, user: any) {
    await this.requireBusiness('real_estate');
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid property ID');
    const updated = await this.withBookingLocks(
      'real_estate',
      [`property:${id}`],
      async () => {
        const property = await this.properties.findById(id).exec();
        if (!property) throw new NotFoundException('Property not found');
        await this.assertOwnerAccess(String(property.ownerId), user);
        this.assertUnchanged(property, input.expectedUpdatedAt);
        const ownerId = input.ownerId || String(property.ownerId);
        await this.assertOwnerAccess(ownerId, user);
        await this.users.assertActiveTenantMember(ownerId, user.tenantId);
        const { expectedUpdatedAt: _version, ...fields } = input;
        Object.assign(property, fields, {
          currency: input.currency.toUpperCase(),
          ownerId: new Types.ObjectId(ownerId),
        });
        await property.save();
        await this.record(
          ActivityType.PROPERTY_UPDATED,
          property._id,
          user.userId,
          'PROPERTY',
          { changedFields: Object.keys(fields) },
        );
        return property;
      },
    );
    return { success: true, data: updated };
  }

  async updateBuyerRequirement(
    id: string,
    input: UpdateBuyerRequirementDto,
    user: any,
  ) {
    await this.requireBusiness('real_estate');
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid buyer requirement ID');
    if (input.maxPrice < input.minPrice)
      throw new BadRequestException(
        'Maximum budget must be at least the minimum budget',
      );
    const updated = await this.withBookingLocks(
      'real_estate',
      [`requirement:${id}`],
      async () => {
        const requirement = await this.requirements.findById(id).exec();
        if (!requirement)
          throw new NotFoundException('Buyer requirement not found');
        await this.assertOwnerAccess(String(requirement.ownerId), user);
        this.assertUnchanged(requirement, input.expectedUpdatedAt);
        if (String(requirement.customerId) !== input.customerId)
          throw new BadRequestException(
            'Create a separate requirement for a different client',
          );
        await this.customers.findOne(input.customerId, user);
        const ownerId = input.ownerId || String(requirement.ownerId);
        await this.assertOwnerAccess(ownerId, user);
        await this.users.assertActiveTenantMember(ownerId, user.tenantId);
        const { expectedUpdatedAt: _version, ...fields } = input;
        Object.assign(requirement, fields, {
          currency: input.currency.toUpperCase(),
          ownerId: new Types.ObjectId(ownerId),
        });
        await requirement.save();
        await this.record(
          ActivityType.BUYER_REQUIREMENT_CREATED,
          requirement._id,
          user.userId,
          'BUYER_REQUIREMENT',
          { action: 'updated', changedFields: Object.keys(fields) },
        );
        return requirement;
      },
    );
    return { success: true, data: updated };
  }

  async rescheduleSiteVisit(
    id: string,
    input: RescheduleSiteVisitDto,
    user: any,
  ) {
    await this.requireBusiness('real_estate');
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid site visit ID');
    const startsAt = this.date(input.startsAt);
    const endsAt = this.date(input.endsAt);
    if (
      startsAt <= new Date() ||
      endsAt <= startsAt ||
      endsAt.getTime() - startsAt.getTime() > 8 * 60 * 60 * 1000
    )
      throw new BadRequestException(
        'Choose a future visit lasting no more than eight hours',
      );
    const visit = await this.visits.findById(id).exec();
    if (!visit) throw new NotFoundException('Site visit not found');
    await this.assertOwnerAccess(String(visit.agentId), user);
    const updated = await this.withBookingLocks(
      'real_estate',
      [`agent:${visit.agentId}`, `property:${visit.propertyId}`],
      async () => {
        const current = await this.visits.findById(id).exec();
        if (!current) throw new NotFoundException('Site visit not found');
        await this.assertOwnerAccess(String(current.agentId), user);
        this.assertUnchanged(current, input.expectedUpdatedAt);
        if (current.status !== 'SCHEDULED')
          throw new ConflictException(
            'Only scheduled visits can be rescheduled',
          );
        const property = await this.properties
          .findById(current.propertyId)
          .exec();
        if (!property || property.status !== 'AVAILABLE')
          throw new ConflictException(
            'This property is not available for site visits',
          );
        await this.users.assertActiveTenantMember(
          String(current.agentId),
          user.tenantId,
        );
        const busy = await this.withCompanyOffices(() =>
          this.visits
            .exists({
              _id: { $ne: current._id },
              status: 'SCHEDULED',
              startsAt: { $lt: endsAt },
              endsAt: { $gt: startsAt },
              $or: [
                { agentId: current.agentId },
                { propertyId: current.propertyId },
              ],
            })
            .exec(),
        );
        if (busy)
          throw new ConflictException(
            'The agent or property already has a visit at that time',
          );
        current.startsAt = startsAt;
        current.endsAt = endsAt;
        await current.save();
        await this.record(
          ActivityType.SITE_VISIT_UPDATED,
          current._id,
          user.userId,
          'SITE_VISIT',
          { action: 'rescheduled', startsAt, endsAt },
        );
        return current;
      },
    );
    return { success: true, data: updated };
  }

  async listProperties(query: any, user: any) {
    await this.requireBusiness('real_estate');
    const filter: any = {};
    if (!hasCompanyRecordAccess(user))
      filter.ownerId = user.canViewHierarchy
        ? {
            $in: (await this.visibleUserIds(user)).map(
              (id) => new Types.ObjectId(id),
            ),
          }
        : new Types.ObjectId(user.userId);
    for (const key of ['status', 'listingType', 'city', 'propertyType'])
      if (query[key])
        filter[key] =
          key === 'city' || key === 'propertyType'
            ? new RegExp(this.escape(String(query[key]).slice(0, 80)), 'i')
            : query[key];
    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      filter.price = {};
      if (query.minPrice !== undefined)
        filter.price.$gte = Number(query.minPrice);
      if (query.maxPrice !== undefined)
        filter.price.$lte = Number(query.maxPrice);
    }
    return {
      success: true,
      data: await this.properties
        .find(filter)
        .populate('ownerId', 'firstName lastName')
        .sort({ createdAt: -1 })
        .limit(Math.min(Number(query.limit) || 100, 250))
        .lean()
        .exec(),
    };
  }

  async setPropertyStatus(id: string, status: string, user: any) {
    await this.requireBusiness('real_estate');
    const property = await this.properties.findById(id).exec();
    if (!property) throw new NotFoundException('Property not found');
    await this.assertOwnerAccess(property.ownerId.toString(), user);
    const updated = await this.withBookingLocks(
      'real_estate',
      [`property:${id}`],
      async () => {
        const current = await this.properties.findById(id).exec();
        if (!current) throw new NotFoundException('Property not found');
        await this.assertOwnerAccess(current.ownerId.toString(), user);
        current.status = status as any;
        await current.save();
        return current;
      },
    );
    await this.record(
      ActivityType.PROPERTY_UPDATED,
      property._id,
      user.userId,
      'PROPERTY',
      { status },
    );
    return { success: true, data: updated };
  }

  async createBuyerRequirement(input: BuyerRequirementDto, user: any) {
    await this.requireBusiness('real_estate');
    if (input.maxPrice < input.minPrice)
      throw new BadRequestException(
        'Maximum budget must be at least the minimum budget',
      );
    const customer = (await this.customers.findOne(input.customerId, user))
      .data as any;
    const ownerId = input.ownerId || user.userId;
    await this.assertOwnerAccess(ownerId, user);
    await this.users.assertActiveTenantMember(ownerId, user.tenantId);
    const requirement = await this.requirements.create({
      ...input,
      officeId: customer.officeId,
      currency: input.currency.toUpperCase(),
      ownerId: new Types.ObjectId(ownerId),
      createdBy: new Types.ObjectId(user.userId),
    });
    await this.record(
      ActivityType.BUYER_REQUIREMENT_CREATED,
      requirement._id,
      user.userId,
      'BUYER_REQUIREMENT',
    );
    return { success: true, data: requirement };
  }

  async matchProperties(requirementId: string, user: any) {
    await this.requireBusiness('real_estate');
    const requirement = await this.requirements
      .findById(requirementId)
      .lean()
      .exec();
    if (!requirement)
      throw new NotFoundException('Buyer requirement not found');
    await this.assertOwnerAccess(requirement.ownerId.toString(), user);
    const filter: any = {
      status: 'AVAILABLE',
      listingType: requirement.listingType,
      currency: requirement.currency,
      city: new RegExp(`^${this.escape(requirement.city)}$`, 'i'),
      price: { $gte: requirement.minPrice, $lte: requirement.maxPrice },
    };
    if (!hasCompanyRecordAccess(user)) {
      filter.ownerId = {
        $in: (await this.visibleUserIds(user)).map(
          (id) => new Types.ObjectId(id),
        ),
      };
    }
    if (requirement.bedrooms != null)
      filter.bedrooms = { $gte: requirement.bedrooms };
    if (requirement.propertyType)
      filter.propertyType = new RegExp(
        `^${this.escape(requirement.propertyType)}$`,
        'i',
      );
    return {
      success: true,
      data: await this.properties
        .find(filter)
        .populate('ownerId', 'firstName lastName')
        .sort({ price: 1 })
        .limit(100)
        .lean()
        .exec(),
    };
  }

  async listBuyerRequirements(user: any) {
    await this.requireBusiness('real_estate');
    const filter: any = {};
    if (!hasCompanyRecordAccess(user))
      filter.ownerId = user.canViewHierarchy
        ? {
            $in: (await this.visibleUserIds(user)).map(
              (id) => new Types.ObjectId(id),
            ),
          }
        : new Types.ObjectId(user.userId);
    return {
      success: true,
      data: await this.requirements
        .find(filter)
        .populate('customerId', 'name phone email')
        .sort({ createdAt: -1 })
        .limit(200)
        .lean()
        .exec(),
    };
  }

  async createSiteVisit(input: SiteVisitDto, user: any) {
    await this.requireBusiness('real_estate');
    const startsAt = this.date(input.startsAt);
    const endsAt = this.date(input.endsAt);
    if (
      endsAt <= startsAt ||
      endsAt.getTime() - startsAt.getTime() > 8 * 60 * 60 * 1000
    )
      throw new BadRequestException('Choose a valid site visit duration');
    const property = await this.properties.findById(input.propertyId).exec();
    if (!property || property.status !== 'AVAILABLE')
      throw new ConflictException(
        'This property is not available for site visits',
      );
    await this.assertOwnerAccess(property.ownerId.toString(), user);
    await this.customers.findOne(input.customerId, user);
    const agentId = input.agentId || user.userId;
    await this.assertOwnerAccess(agentId, user);
    await this.users.assertActiveTenantMember(agentId, user.tenantId);
    const visit = await this.withBookingLocks(
      'real_estate',
      [`agent:${agentId}`, `property:${input.propertyId}`],
      async () => {
        const currentProperty = await this.properties
          .findById(input.propertyId)
          .exec();
        if (!currentProperty || currentProperty.status !== 'AVAILABLE')
          throw new ConflictException(
            'This property is not available for site visits',
          );
        await this.assertOwnerAccess(currentProperty.ownerId.toString(), user);
        const busy = await this.withCompanyOffices(() =>
          this.visits
            .exists({
              agentId: new Types.ObjectId(agentId),
              status: 'SCHEDULED',
              startsAt: { $lt: endsAt },
              endsAt: { $gt: startsAt },
            })
            .exec(),
        );
        if (busy)
          throw new ConflictException(
            'The agent already has a site visit at that time',
          );
        const propertyBusy = await this.withCompanyOffices(() =>
          this.visits
            .exists({
              propertyId: new Types.ObjectId(input.propertyId),
              status: 'SCHEDULED',
              startsAt: { $lt: endsAt },
              endsAt: { $gt: startsAt },
            })
            .exec(),
        );
        if (propertyBusy)
          throw new ConflictException(
            'The property already has a site visit at that time',
          );
        return this.visits.create({
          ...input,
          officeId: currentProperty.officeId,
          startsAt,
          endsAt,
          agentId: new Types.ObjectId(agentId),
          createdBy: new Types.ObjectId(user.userId),
        });
      },
    );
    await this.record(
      ActivityType.SITE_VISIT_CREATED,
      visit._id,
      user.userId,
      'SITE_VISIT',
    );
    return { success: true, data: visit };
  }

  async listSiteVisits(query: any, user: any) {
    await this.requireBusiness('real_estate');
    const filter: any = {};
    if (!hasCompanyRecordAccess(user))
      filter.agentId = user.canViewHierarchy
        ? {
            $in: (await this.visibleUserIds(user)).map(
              (id) => new Types.ObjectId(id),
            ),
          }
        : new Types.ObjectId(user.userId);
    if (query.propertyId)
      filter.propertyId = new Types.ObjectId(query.propertyId);
    if (query.customerId)
      filter.customerId = new Types.ObjectId(query.customerId);
    return {
      success: true,
      data: await this.visits
        .find(filter)
        .populate('propertyId', 'title address city')
        .populate('customerId', 'name phone')
        .populate('agentId', 'firstName lastName')
        .sort({ startsAt: 1 })
        .limit(250)
        .lean()
        .exec(),
    };
  }

  async changeSiteVisitStatus(id: string, status: string, user: any) {
    await this.requireBusiness('real_estate');
    const visit = await this.visits.findById(id).exec();
    if (!visit) throw new NotFoundException('Site visit not found');
    if (
      !hasCompanyRecordAccess(user) &&
      visit.agentId.toString() !== user.userId &&
      !(await this.visibleUserIds(user)).includes(visit.agentId.toString())
    )
      throw new ForbiddenException('You cannot update this visit');
    if (visit.status !== 'SCHEDULED')
      throw new ConflictException('This visit is already closed');
    const updated = await this.withBookingLocks(
      'real_estate',
      [`agent:${visit.agentId}`, `property:${visit.propertyId}`],
      async () => {
        const current = await this.visits.findById(id).exec();
        if (!current) throw new NotFoundException('Site visit not found');
        await this.assertOwnerAccess(current.agentId.toString(), user);
        if (current.status !== 'SCHEDULED')
          throw new ConflictException('This visit is already closed');
        current.status = status;
        await current.save();
        return current;
      },
    );
    await this.record(
      ActivityType.SITE_VISIT_UPDATED,
      visit._id,
      user.userId,
      'SITE_VISIT',
      { status },
    );
    return { success: true, data: updated };
  }

  private async withBookingLocks<T>(
    businessType: 'clinic' | 'real_estate',
    resources: string[],
    operation: () => Promise<T>,
  ): Promise<T> {
    const tenant = getTenantContext()?.tenantId;
    if (!tenant) throw new ForbiddenException('Company context is required');
    const tenantId = new Types.ObjectId(tenant);
    const keys = [...new Set(resources)].sort();
    // Allocate stable rows before starting the transaction; first-use requests can race on the unique index.
    for (const resource of keys) {
      try {
        await this.bookingLocks
          .updateOne(
            { tenantId, resource },
            { $setOnInsert: { tenantId, resource, revision: 0 } },
            { upsert: true },
          )
          .exec();
      } catch (error) {
        if (
          (error as any)?.code !== 11000 ||
          !(await this.bookingLocks.exists({ tenantId, resource }).exec())
        )
          throw error;
      }
    }
    return this.connection.transaction(
      async (session) => {
        // Share the company fence with configuration changes before checking booking state.
        const company = await this.tenants.updateOne(
          { _id: tenantId, status: 'active' },
          { $inc: { resourceRevision: 1 } },
          { session },
        );
        if (!company.matchedCount)
          throw new ForbiddenException('Active company is required');
        await this.requireBusiness(businessType);
        for (const resource of keys) {
          const result = await this.bookingLocks
            .updateOne(
              { tenantId, resource },
              { $inc: { revision: 1 } },
              { session },
            )
            .exec();
          if (result.matchedCount !== 1)
            throw new ConflictException(
              'Booking resource is unavailable; retry the request',
            );
        }
        return operation();
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary',
      },
    );
  }

  private async assertAppointmentSlot(
    practitionerId: string,
    startsAt: Date,
    endsAt: Date,
    timeZone: string,
    excludeId?: string,
  ) {
    if (
      endsAt <= startsAt ||
      endsAt.getTime() - startsAt.getTime() > 4 * 60 * 60 * 1000
    )
      throw new BadRequestException('Choose a valid appointment duration');
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const startParts = Object.fromEntries(
      formatter.formatToParts(startsAt).map((part) => [part.type, part.value]),
    );
    const endParts = Object.fromEntries(
      formatter.formatToParts(endsAt).map((part) => [part.type, part.value]),
    );
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
      startParts.weekday,
    );
    const startTime = `${startParts.hour}:${startParts.minute}`;
    const endTime = `${endParts.hour}:${endParts.minute}`;
    if (day < 0 || startParts.weekday !== endParts.weekday)
      throw new BadRequestException(
        'Appointment must fit within one availability day',
      );
    const window = await this.availability
      .findOne({
        practitionerId: new Types.ObjectId(practitionerId),
        dayOfWeek: day,
        isActive: true,
      })
      .lean()
      .exec();
    if (
      !window ||
      window.timeZone !== timeZone ||
      startTime < window.startTime ||
      endTime > window.endTime
    )
      throw new ConflictException(
        'The practitioner is unavailable during this time',
      );
    const overlap: any = {
      practitionerId: new Types.ObjectId(practitionerId),
      status: 'BOOKED',
      startsAt: { $lt: endsAt },
      endsAt: { $gt: startsAt },
    };
    if (excludeId) overlap._id = { $ne: new Types.ObjectId(excludeId) };
    if (
      await this.withCompanyOffices(() =>
        this.appointments.exists(overlap).exec(),
      )
    )
      throw new ConflictException(
        'The practitioner already has an appointment at that time',
      );
  }

  private async findAppointment(id: string, user: any) {
    if (!Types.ObjectId.isValid(id))
      throw new NotFoundException('Appointment not found');
    const appointment = await this.appointments.findById(id).exec();
    if (!appointment) throw new NotFoundException('Appointment not found');
    if (
      !hasCompanyRecordAccess(user) &&
      appointment.practitionerId.toString() !== user.userId &&
      !(await this.visibleUserIds(user)).includes(
        appointment.practitionerId.toString(),
      )
    )
      throw new ForbiddenException('You cannot access this appointment');
    return appointment;
  }

  private async assertOwnerAccess(ownerId: string, user: any) {
    if (hasCompanyRecordAccess(user)) return;
    if (
      user.canViewHierarchy &&
      (await this.visibleUserIds(user)).includes(ownerId)
    )
      return;
    if (ownerId !== user.userId)
      throw new ForbiddenException('You cannot access this record');
  }
  private async visibleUserIds(user: any): Promise<string[]> {
    return [
      user.userId,
      ...(user.canViewHierarchy
        ? await this.users.getSubordinateIds(user.userId)
        : []),
    ];
  }
  // Occupancy checks include all offices in this company without exposing other offices' records.
  private withCompanyOffices<T>(operation: () => Promise<T>): Promise<T> {
    const context = getTenantContext();
    if (!context?.tenantId)
      throw new ForbiddenException('Company context is required');
    return runWithTenant({ ...context, allOffices: true }, operation);
  }
  private async record(
    type: ActivityType,
    entityId: Types.ObjectId,
    userId: string,
    entityType: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.activities.log({
      type,
      entityId,
      userId: new Types.ObjectId(userId),
      entityType,
      metadata,
    });
  }
  private async requireBusiness(type: 'clinic' | 'real_estate') {
    const config = await this.customization.get();
    if (
      config.businessType !== type &&
      !(type === 'clinic' && config.businessType === 'hospital')
    )
      throw new ForbiddenException(
        `This feature is only available for ${type.replace('_', ' ')} workspaces`,
      );
  }
  private date(value: string): Date {
    const result = new Date(value);
    if (!Number.isFinite(result.getTime()))
      throw new BadRequestException('Invalid date/time');
    return result;
  }
  private validTime(value: string): boolean {
    return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  }
  private validateTimeZone(value: string) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value }).format();
    } catch {
      throw new BadRequestException('Use a valid IANA time zone');
    }
  }
  private escape(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
}
