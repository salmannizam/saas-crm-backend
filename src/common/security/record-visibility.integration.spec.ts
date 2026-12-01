import { TenantSchema } from '../../tenants/schemas/tenant.schema';
import { AuditLogSchema } from '../../audit-logs/schemas/audit-log.schema';
import { AuditLogsService } from '../../audit-logs/audit-logs.service';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { installTenantIsolation } from '../tenancy/tenant-isolation.plugin';
import { runWithTenant } from '../tenancy/tenant-context';
import { PERMISSIONS } from '../constants/permissions';
import { UserSchema } from '../../users/schemas/user.schema';
import { AccountSchema } from '../../identity/schemas/account.schema';
import { RoleSchema } from '../../roles/schemas/role.schema';
import { UsersService } from '../../users/users.service';
import { CustomerSchema } from '../../customers/schemas/customer.schema';
import { CustomersService } from '../../customers/customers.service';
import { LeadSchema } from '../../leads/schemas/lead.schema';
import { LeadsService } from '../../leads/leads.service';
import { DealSchema } from '../../deals/schemas/deal.schema';
import { DealsService } from '../../deals/deals.service';
import { TaskSchema } from '../../tasks/schemas/task.schema';
import { TasksService } from '../../tasks/tasks.service';
import { FollowUpSchema } from '../../follow-ups/schemas/follow-up.schema';
import { FollowUpsService } from '../../follow-ups/follow-ups.service';
import { QuotationSchema } from '../../quotations/schemas/quotation.schema';
import { QuotationsService } from '../../quotations/quotations.service';
import { InvoiceSchema } from '../../invoices/schemas/invoice.schema';
import { InvoicesService } from '../../invoices/invoices.service';
import { NoteSchema } from '../../notes/schemas/note.schema';
import { NotesService } from '../../notes/notes.service';
import { CommentSchema } from '../../comments/schemas/comment.schema';
import { CommentsService } from '../../comments/comments.service';
import { FileSchema } from '../../files/schemas/file.schema';
import { FilesService } from '../../files/files.service';
import { ActivitySchema } from '../../activities/schemas/activity.schema';
import { ActivitiesService } from '../../activities/activities.service';
import { ContactSchema } from '../../contacts/schemas/contact.schema';
import { ContactsService } from '../../contacts/contacts.service';
import { DashboardService } from '../../dashboard/dashboard.service';
import { ReportsService } from '../../reports/reports.service';
import { ClinicAvailabilitySchema } from '../../industry/schemas/clinic-availability.schema';
import { ClinicAppointmentSchema } from '../../industry/schemas/clinic-appointment.schema';
import { PropertySchema } from '../../industry/schemas/property.schema';
import { BuyerRequirementSchema } from '../../industry/schemas/buyer-requirement.schema';
import { SiteVisitSchema } from '../../industry/schemas/site-visit.schema';
import { IndustryService } from '../../industry/industry.service';
import { BookingLockSchema } from '../../industry/schemas/booking-lock.schema';

const testUri = process.env.CRM_ISOLATION_TEST_URI;
const integration = testUri ? describe : describe.skip;
const definitions = [
  ['Customer', CustomerSchema, CustomersService, 'customerModel'],
  ['Lead', LeadSchema, LeadsService, 'leadModel'],
  ['Deal', DealSchema, DealsService, 'dealModel'],
  ['Task', TaskSchema, TasksService, 'taskModel'],
  ['FollowUp', FollowUpSchema, FollowUpsService, 'followUpModel'],
  ['Quotation', QuotationSchema, QuotationsService, 'quotationModel'],
  ['Invoice', InvoiceSchema, InvoicesService, 'invoiceModel'],
  ['Note', NoteSchema, NotesService, 'noteModel'],
  ['Comment', CommentSchema, CommentsService, 'commentModel'],
  ['File', FileSchema, FilesService, 'fileModel'],
  ['Activity', ActivitySchema, ActivitiesService, 'activityModel'],
] as const;

integration('real database record visibility', () => {
  const databaseName = `crm_record_visibility_${new Types.ObjectId()}`;
  const companies = [new Types.ObjectId(), new Types.ObjectId()];
  const offices = [new Types.ObjectId(), new Types.ObjectId()];
  const actors = Array.from({ length: 4 }, () => new Types.ObjectId());
  const rows: Record<string, Types.ObjectId[]> = {};
  const models: Record<string, Model<any>> = {};
  const services: Record<string, any> = {};
  let connection: Connection;
  let users: UsersService;
  let industry: IndustryService;
  const customization = {
    get: async () => ({
      businessType: 'clinic',
      leadStatuses: [],
      dealStages: [],
    }),
    customFieldFilters: () => ({}),
    searchClauses: () => [],
    toCsv: (_entity: string, records: any[]) =>
      JSON.stringify(records.map((record) => String(record._id)).sort()),
  };
  const member = {
    userId: String(actors[0]),
    tenantId: String(companies[0]),
    permissions: [],
    canViewHierarchy: false,
  };
  const manager = { ...member, canViewHierarchy: true };
  // The company permission is explicit; there is no wildcard or reporting-tree reliance.
  const admin = { ...member, permissions: [PERMISSIONS.RECORD_ACCESS_ALL] };
  const inCompany = <T>(operation: () => T, assignedOffice = false) =>
    runWithTenant(
      {
        tenantId: String(companies[0]),
        allOffices: !assignedOffice,
        officeIds: [String(offices[0])],
      },
      operation,
    );
  const ids = (records: any[]) => records.map((row) => String(row._id)).sort();
  const resultRows = (result: any) =>
    result.data?.items ||
    result.data?.customers ||
    result.data?.comments ||
    result.items ||
    result.data;

  beforeAll(async () => {
    // Raw fixture insertion avoids unrelated document validation; queries use real schemas/plugins.
    connection = mongoose.createConnection(testUri!, {
      dbName: databaseName,
      autoIndex: false,
      serverSelectionTimeoutMS: 3000,
    });
    installTenantIsolation(connection);
    await connection.asPromise();
    connection.base.set('transactionAsyncLocalStorage', true);
    models.BookingLock = connection.model(
      'BookingLock',
      BookingLockSchema.clone(),
    );
    await models.BookingLock.createIndexes();
    models.Tenant = connection.model('Tenant', TenantSchema.clone());
    await models.Tenant.collection.insertMany(
      companies.map((_id, i) => ({
        _id,
        name: `Company ${i}`,
        slug: `company-${i}`,
        status: 'active',
        ownerAccountId: new Types.ObjectId(),
      })),
    );
    models.AuditLog = connection.model('AuditLog', AuditLogSchema.clone());
    const businessAudit = new AuditLogsService(models.AuditLog);
    models.Account = connection.model('Account', AccountSchema.clone());
    models.Role = connection.model('Role', RoleSchema.clone());
    models.User = connection.model('User', UserSchema.clone());
    await models.User.collection.insertMany(
      actors.map((_id, i) => ({
        _id,
        tenantId: companies[i === 3 ? 1 : 0],
        firstName: `Actor ${i}`,
        isActive: true,
        isSuperAdmin: false,
        reportingToUserId: i === 1 || i === 3 ? actors[0] : null,
      })),
    );
    users = Object.assign(Object.create(UsersService.prototype), {
      userModel: models.User,
      membershipsService: { getMembershipStatuses: async () => new Map() },
    });
    for (const [name, schema, Service, modelField] of definitions) {
      models[name] = connection.model(name, schema.clone());
      rows[name] = Array.from({ length: 5 }, () => new Types.ObjectId());
      await models[name].collection.insertMany(
        rows[name].map((_id, i) => ({
          _id,
          tenantId: companies[i === 4 ? 1 : 0],
          officeId: offices[i === 3 ? 1 : 0],
          assignedTo: actors[i === 4 ? 3 : Math.min(i, 2)],
          ownerId: actors[i === 4 ? 3 : Math.min(i, 2)],
          createdBy: actors[i === 4 ? 3 : Math.min(i, 2)],
          uploadedBy: actors[i === 4 ? 3 : Math.min(i, 2)],
          userId: actors[i === 4 ? 3 : Math.min(i, 2)],
          name: `Record ${i}`,
          firstName: `Record ${i}`,
          title: `Record ${i}`,
          status: 'OPEN',
          stage: 'NEW',
          currency: 'INR',
          value: 100,
          createdAt: new Date(),
          updatedAt: new Date(),
          fileSize: 4,
          isPublic: false,
        })),
      );
      services[name] = Object.assign(Object.create(Service.prototype), {
        [modelField]: models[name],
        businessAudit,
        auditLogs: businessAudit,
        usersService: users,
        customization,
      });
    }
    models.Contact = connection.model('Contact', ContactSchema.clone());
    rows.Contact = Array.from({ length: 5 }, () => new Types.ObjectId());
    await models.Contact.collection.insertMany(
      rows.Contact.map((_id, i) => ({
        _id,
        tenantId: companies[i === 4 ? 1 : 0],
        officeId: offices[i === 3 ? 1 : 0],
        customerId: rows.Customer[i],
        createdBy: actors[2],
        firstName: `Contact ${i}`,
      })),
    );
    services.Contact = Object.assign(Object.create(ContactsService.prototype), {
      contactModel: models.Contact,
      businessAudit,
      usersService: users,
      customersService: services.Customer,
      customization,
    });
    for (const [name, schema] of [
      ['ClinicAvailability', ClinicAvailabilitySchema],
      ['ClinicAppointment', ClinicAppointmentSchema],
      ['Property', PropertySchema],
      ['BuyerRequirement', BuyerRequirementSchema],
      ['SiteVisit', SiteVisitSchema],
    ] as const) {
      models[name] = connection.model(name, schema.clone());
      rows[name] = Array.from({ length: 5 }, () => new Types.ObjectId());
      await models[name].collection.insertMany(
        rows[name].map((_id, i) => ({
          _id,
          tenantId: companies[i === 4 ? 1 : 0],
          officeId: offices[i === 3 ? 1 : 0],
          practitionerId: actors[i === 4 ? 3 : Math.min(i, 2)],
          ownerId: actors[i === 4 ? 3 : Math.min(i, 2)],
          agentId: actors[i === 4 ? 3 : Math.min(i, 2)],
          createdBy: actors[2],
          patientId: rows.Customer[i],
          customerId: rows.Customer[i],
          propertyId: rows.Property?.[i],
          status:
            name === 'Property'
              ? 'AVAILABLE'
              : name === 'SiteVisit'
                ? 'SCHEDULED'
                : 'BOOKED',
          startsAt: new Date('2026-10-10T09:00:00Z'),
          endsAt: new Date('2026-10-10T10:00:00Z'),
          timeZone: 'UTC',
          title: `Property ${i}`,
          city: 'Test City',
          listingType: 'SALE',
          currency: 'INR',
          price: 100,
          minPrice: 0,
          maxPrice: 200,
          dayOfWeek: i,
        })),
      );
    }
    industry = Object.assign(Object.create(IndustryService.prototype), {
      connection,
      bookingLocks: models.BookingLock,
      tenants: models.Tenant,
      availability: models.ClinicAvailability,
      appointments: models.ClinicAppointment,
      properties: models.Property,
      requirements: models.BuyerRequirement,
      visits: models.SiteVisit,
      customization,
      users,
      activities: { log: async () => undefined },
    });
    // Appointment/property assignment validation uses the real company-scoped user lookup.
    users.assertActiveTenantMember = async (id: string) =>
      models.User.findById(id).exec();
  });

  afterAll(async () => {
    if (connection?.readyState === 1) await connection.dropDatabase();
    await connection?.close();
  });

  for (const name of [...definitions.map(([name]) => name), 'Contact']) {
    it(`${name}: company administrators see unrelated company records`, async () => {
      const result = await inCompany(() => services[name].findAll({}, admin));
      expect(ids(resultRows(result))).toEqual(
        rows[name].slice(0, 4).map(String).sort(),
      );
    });
    it(`${name}: managers see their own and team records only`, async () => {
      const result = await inCompany(() => services[name].findAll({}, manager));
      expect(ids(resultRows(result))).toEqual(
        rows[name].slice(0, 2).map(String).sort(),
      );
    });
    it(`${name}: members do not inherit subordinate access`, async () => {
      const result = await inCompany(() => services[name].findAll({}, member));
      expect(ids(resultRows(result))).toEqual([String(rows[name][0])]);
    });
    it(`${name}: company record permission does not bypass office restrictions`, async () => {
      const result = await inCompany(
        () => services[name].findAll({}, admin),
        true,
      );
      expect(ids(resultRows(result))).toEqual(
        rows[name].slice(0, 3).map(String).sort(),
      );
    });
    it(`${name}: detail routes enforce company/team/member scope`, async () => {
      await inCompany(async () => {
        await expect(
          services[name].findOne(String(rows[name][2]), admin),
        ).resolves.toBeDefined();
        await expect(
          services[name].findOne(String(rows[name][1]), manager),
        ).resolves.toBeDefined();
        await expect(
          services[name].findOne(String(rows[name][1]), member),
        ).rejects.toThrow();
        await expect(
          services[name].findOne(String(rows[name][2]), manager),
        ).rejects.toThrow();
        await expect(
          services[name].findOne(String(rows[name][4]), admin),
        ).rejects.toThrow();
      });
    });
    if (!['File', 'Activity'].includes(name)) {
      it(`${name}: mutations deny records outside the actor's scope`, async () => {
        await inCompany(async () => {
          for (const actor of [member, manager]) {
            const id = String(rows[name][actor === member ? 1 : 2]);
            const operation =
              name === 'Customer'
                ? services[name].update(id, {}, actor)
                : services[name].update(id, {}, actor.userId, actor);
            await expect(operation).rejects.toThrow();
          }
        });
      });
    }
  }

  it('user hierarchy excludes foreign-company reports and unprivileged listings exclude subordinates', async () => {
    await inCompany(async () => {
      expect(await users.getSubordinateIds(member.userId)).toEqual([
        String(actors[1]),
      ]);
      expect(ids((await users.findAll({}, admin)).items)).toEqual(
        actors.slice(0, 3).map(String).sort(),
      );
      expect(ids((await users.findAll({}, manager)).items)).toEqual(
        actors.slice(0, 2).map(String).sort(),
      );
      expect(ids((await users.findAll({}, member)).items)).toEqual([
        String(actors[0]),
      ]);
    });
  });

  it('user detail and mutation routes cannot bypass list scope', async () => {
    await inCompany(async () => {
      await expect(
        users.findById(String(actors[2]), admin),
      ).resolves.toBeDefined();
      await expect(
        users.findById(String(actors[1]), manager),
      ).resolves.toBeDefined();
      await expect(users.findById(String(actors[1]), member)).rejects.toThrow(
        'do not have access',
      );
      await expect(users.findById(String(actors[3]), admin)).rejects.toThrow(
        'not found',
      );
      await expect(
        users.update(String(actors[2]), { firstName: 'changed' }, manager),
      ).rejects.toThrow('do not have access');
      await expect(users.delete(String(actors[1]), member)).rejects.toThrow(
        'do not have access',
      );
      await expect(
        users.update(
          member.userId,
          { roleId: String(new Types.ObjectId()) },
          member,
        ),
      ).rejects.toThrow('Role update permission');
      await expect(
        users.update(
          member.userId,
          { reportingToUserId: String(actors[2]) },
          member,
        ),
      ).rejects.toThrow('Role update permission');
    });
  });

  it('dashboard and report totals use the same record and office scope', async () => {
    await inCompany(async () => {
      for (const Service of [DashboardService, ReportsService]) {
        const service = Object.assign(Object.create(Service.prototype), {
          usersService: users,
        });
        for (const [actor, expected] of [
          [admin, 4],
          [manager, 2],
          [member, 1],
        ] as const) {
          const filter = await service.buildHierarchyFilter(actor, 'ownerId');
          expect(await models.Customer.countDocuments(filter)).toBe(expected);
        }
      }
    });
  });

  it('private file downloads deny unauthorized users before asking storage for a link', async () => {
    const getPresignedDownloadUrl = jest
      .fn()
      .mockResolvedValue({ url: 'https://storage.example.test/signed' });
    services.File.storageService = { getPresignedDownloadUrl };
    await inCompany(async () => {
      await expect(
        services.File.getDownloadUrl(String(rows.File[1]), member),
      ).rejects.toThrow('do not have access');
      expect(getPresignedDownloadUrl).not.toHaveBeenCalled();
      await expect(
        services.File.getDownloadUrl(String(rows.File[2]), admin),
      ).resolves.toBeDefined();
      await expect(
        services.File.getDownloadUrl(String(rows.File[1]), manager),
      ).resolves.toBeDefined();
      await expect(
        services.File.getDownloadUrl(String(rows.File[4]), admin),
      ).rejects.toThrow('not found');
    });
  });

  for (const name of ['Lead', 'Customer', 'Deal', 'Contact']) {
    it(`${name}: search and export cannot expand record scope`, async () => {
      await inCompany(async () => {
        const search = `${name === 'Contact' ? 'Contact' : 'Record'} 2`;
        expect(
          resultRows(await services[name].findAll({ search }, member)),
        ).toHaveLength(0);
        expect(
          resultRows(await services[name].findAll({ search }, admin)),
        ).toHaveLength(1);
        expect(JSON.parse(await services[name].exportCsv(member))).toEqual([
          String(rows[name][0]),
        ]);
        expect(JSON.parse(await services[name].exportCsv(admin))).toEqual(
          rows[name].slice(0, 4).map(String).sort(),
        );
      });
    });
  }

  it('clinic reads reject subordinate availability and practitioner filter overrides for members', async () => {
    await inCompany(async () => {
      await expect(
        industry.getAvailability(String(actors[1]), member),
      ).rejects.toThrow('cannot view');
      await expect(
        industry.getAvailability(String(actors[1]), manager),
      ).resolves.toBeDefined();
      await expect(
        industry.getAvailability(String(actors[2]), admin),
      ).resolves.toBeDefined();
      await expect(
        industry.listAppointments(
          { practitionerId: String(actors[1]) },
          member,
        ),
      ).rejects.toThrow('cannot view');
      expect(ids((await industry.listAppointments({}, member)).data)).toEqual([
        String(rows.ClinicAppointment[0]),
      ]);
      expect(ids((await industry.listAppointments({}, manager)).data)).toEqual(
        rows.ClinicAppointment.slice(0, 2).map(String).sort(),
      );
      expect(ids((await industry.listAppointments({}, admin)).data)).toEqual(
        rows.ClinicAppointment.slice(0, 4).map(String).sort(),
      );
    });
  });

  it('appointment changes and reschedules deny unauthorized members before changing records', async () => {
    await inCompany(async () => {
      const teamAppointment = String(rows.ClinicAppointment[1]);
      await expect(
        industry.changeAppointmentStatus(teamAppointment, 'CANCELLED', member),
      ).rejects.toThrow('cannot access');
      await expect(
        industry.rescheduleAppointment(teamAppointment, {}, member),
      ).rejects.toThrow('cannot access');
      expect(
        (await models.ClinicAppointment.findById(teamAppointment)).status,
      ).toBe('BOOKED');
      await expect(
        (industry as any).findAppointment(teamAppointment, manager),
      ).resolves.toBeDefined();
      await expect(
        (industry as any).findAppointment(
          String(rows.ClinicAppointment[2]),
          admin,
        ),
      ).resolves.toBeDefined();
    });
  });

  it('real-estate matching applies the same ownership rules as property listing', async () => {
    const previous = customization.get;
    customization.get = async () => ({
      businessType: 'real_estate',
      leadStatuses: [],
      dealStages: [],
    });
    try {
      await inCompany(async () => {
        for (const [actor, count] of [
          [member, 1],
          [manager, 2],
          [admin, 4],
        ] as const) {
          expect(
            (
              await industry.matchProperties(
                String(rows.BuyerRequirement[0]),
                actor,
              )
            ).data,
          ).toHaveLength(count);
          expect((await industry.listProperties({}, actor)).data).toHaveLength(
            count,
          );
          expect(
            (await industry.listBuyerRequirements(actor)).data,
          ).toHaveLength(count);
          expect((await industry.listSiteVisits({}, actor)).data).toHaveLength(
            count,
          );
        }
        await expect(
          industry.changeSiteVisitStatus(
            String(rows.SiteVisit[1]),
            'CANCELLED',
            member,
          ),
        ).rejects.toThrow('cannot update');
        await expect(
          industry.changeSiteVisitStatus(
            String(rows.SiteVisit[1]),
            'CANCELLED',
            manager,
          ),
        ).resolves.toBeDefined();
        await expect(
          industry.changeSiteVisitStatus(
            String(rows.SiteVisit[2]),
            'CANCELLED',
            admin,
          ),
        ).resolves.toBeDefined();
      });
      await inCompany(async () => {
        expect(
          (
            await industry.matchProperties(
              String(rows.BuyerRequirement[0]),
              admin,
            )
          ).data,
        ).toHaveLength(3);
      }, true);
    } finally {
      customization.get = previous;
    }
  });

  it('industry creation rejects assignment to an unrelated colleague before writes', async () => {
    await inCompany(async () => {
      await expect(
        industry.createAppointment(
          { practitionerId: String(actors[2]) } as any,
          member,
        ),
      ).rejects.toThrow('cannot access');
      const previous = customization.get;
      customization.get = async () => ({
        businessType: 'real_estate',
        leadStatuses: [],
        dealStages: [],
      });
      try {
        await expect(
          industry.createProperty(
            { ownerId: String(actors[2]) } as any,
            member,
          ),
        ).rejects.toThrow('cannot access');
      } finally {
        customization.get = previous;
      }
    });
  });
});
