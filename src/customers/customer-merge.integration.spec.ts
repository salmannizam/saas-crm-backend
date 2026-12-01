import mongoose, { Connection, Model, Types } from 'mongoose';
import { CustomersService } from './customers.service';
import { CustomerSchema } from './schemas/customer.schema';
import { UserSchema } from '../users/schemas/user.schema';
import { LeadSchema } from '../leads/schemas/lead.schema';
import { ContactSchema } from '../contacts/schemas/contact.schema';
import { DealSchema } from '../deals/schemas/deal.schema';
import { TaskSchema } from '../tasks/schemas/task.schema';
import { InvoiceSchema } from '../invoices/schemas/invoice.schema';
import { QuotationSchema } from '../quotations/schemas/quotation.schema';
import { FollowUpSchema } from '../follow-ups/schemas/follow-up.schema';
import { ActivitySchema } from '../activities/schemas/activity.schema';
import { NoteSchema } from '../notes/schemas/note.schema';
import { CommentSchema } from '../comments/schemas/comment.schema';
import { FileSchema } from '../files/schemas/file.schema';
import { ClinicAppointmentSchema } from '../industry/schemas/clinic-appointment.schema';
import { BuyerRequirementSchema } from '../industry/schemas/buyer-requirement.schema';
import { SiteVisitSchema } from '../industry/schemas/site-visit.schema';
import { AuditLogSchema } from '../audit-logs/schemas/audit-log.schema';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import {
  WorkspaceCustomizationService,
  defaultWorkspaceCustomization,
} from '../customization/workspace-customization';
import { installTenantIsolation } from '../common/tenancy/tenant-isolation.plugin';
import { runWithTenant } from '../common/tenancy/tenant-context';

const uri = process.env.CRM_ISOLATION_TEST_URI;
const integration = uri ? describe : describe.skip;

integration('customer merge on a disposable real MongoDB replica set', () => {
  const dbName = `crm_merge_${new Types.ObjectId()}`;
  const connections: Connection[] = [];
  const instances: Array<{
    service: CustomersService;
    models: Record<string, Model<any>>;
  }> = [];
  const tenantId = new Types.ObjectId();
  const foreignTenant = new Types.ObjectId();
  const officeId = new Types.ObjectId();
  const otherOffice = new Types.ObjectId();
  const ownerId = new Types.ObjectId();
  const actor = { userId: String(ownerId), permissions: ['record.access_all'] };
  let config = defaultWorkspaceCustomization();
  const scoped = <T>(work: () => T) =>
    runWithTenant(
      {
        tenantId: String(tenantId),
        allOffices: false,
        officeIds: [String(officeId)],
      },
      work,
    );
  const merge = (primary: any, duplicates: any[], instance = 0, user = actor) =>
    scoped(() =>
      instances[instance].service.mergeCustomers(
        String(primary._id),
        duplicates.map((record) => String(record._id)),
        user,
      ),
    );
  const customers = async (count = 3) => {
    const records = Array.from({ length: count }, (_, index) => ({
      _id: new Types.ObjectId(),
      tenantId,
      officeId,
      ownerId,
      name: `Customer ${index}`,
      phone: '1234567890',
      isActive: true,
      customFields: {},
    }));
    await instances[0].models.Customer.collection.insertMany(records);
    return records;
  };
  const raw = (name: string, id: any) =>
    instances[0].models[name].collection.findOne({ _id: id });

  beforeAll(async () => {
    mongoose.set('transactionAsyncLocalStorage', true);
    for (let index = 0; index < 2; index++) {
      const connection = mongoose.createConnection(uri!, {
        dbName,
        serverSelectionTimeoutMS: 3000,
      });
      installTenantIsolation(connection);
      await connection.asPromise();
      connections.push(connection);
      if (!(await connection.db!.admin().command({ hello: 1 })).setName)
        throw new Error('Merge tests require a dedicated replica set');
      const models: Record<string, Model<any>> = {};
      for (const [name, schema] of [
        ['Customer', CustomerSchema],
        ['User', UserSchema],
        ['Lead', LeadSchema],
        ['Contact', ContactSchema],
        ['Deal', DealSchema],
        ['Task', TaskSchema],
        ['Invoice', InvoiceSchema],
        ['Quotation', QuotationSchema],
        ['FollowUp', FollowUpSchema],
        ['Activity', ActivitySchema],
        ['Note', NoteSchema],
        ['Comment', CommentSchema],
        ['File', FileSchema],
        ['ClinicAppointment', ClinicAppointmentSchema],
        ['BuyerRequirement', BuyerRequirementSchema],
        ['SiteVisit', SiteVisitSchema],
        ['AuditLog', AuditLogSchema],
      ] as const)
        models[name] = connection.model(name, schema.clone());
      await Promise.all(Object.values(models).map((model) => model.init()));
      const customization = Object.create(
        WorkspaceCustomizationService.prototype,
      );
      customization.get = async () => config;
      const service = Object.assign(Object.create(CustomersService.prototype), {
        connection,
        customerModel: models.Customer,
        usersService: { getSubordinateIds: async () => [] },
        customization,
        contacts: models.Contact,
        deals: models.Deal,
        tasks: models.Task,
        invoices: models.Invoice,
        quotations: models.Quotation,
        followUps: models.FollowUp,
        activities: models.Activity,
        notes: models.Note,
        comments: models.Comment,
        files: models.File,
        appointments: models.ClinicAppointment,
        requirements: models.BuyerRequirement,
        visits: models.SiteVisit,
        auditLogs: new AuditLogsService(models.AuditLog),
      });
      instances.push({ service, models });
    }
  }, 30000);
  beforeEach(async () => {
    config = defaultWorkspaceCustomization();
    await Promise.all(
      Object.values(instances[0].models).map((model) =>
        model.collection.deleteMany({}),
      ),
    );
    await instances[0].models.User.collection.insertOne({
      _id: ownerId,
      tenantId,
      firstName: 'Owner',
    });
  });
  afterAll(async () => {
    if (connections[0]?.db) await connections[0].dropDatabase();
    await Promise.all(connections.map((connection) => connection.close()));
  });

  it('moves every core and industry reference, including another office, without touching another company', async () => {
    const [primary, duplicate] = await customers(2);
    const refs = [
      ['Contact', 'customerId'],
      ['Deal', 'customerId'],
      ['Task', 'customerId'],
      ['Invoice', 'customerId'],
      ['Quotation', 'customerId'],
      ['ClinicAppointment', 'patientId'],
      ['BuyerRequirement', 'customerId'],
      ['SiteVisit', 'customerId'],
      ['FollowUp', 'entityId'],
      ['Activity', 'entityId'],
      ['Note', 'entityId'],
      ['Comment', 'entityId'],
      ['File', 'entityId'],
    ];
    for (const [name, key] of refs) {
      // These are relation fixtures; unrelated module required fields are tested in their own suites.
      await instances[0].models[name].collection.insertMany([
        {
          tenantId,
          officeId: otherOffice,
          [key]: duplicate._id,
          entityType: 'CUSTOMER',
          email: 'one@example.test',
        },
        {
          tenantId: foreignTenant,
          officeId: otherOffice,
          [key]: duplicate._id,
          entityType: 'CUSTOMER',
          email: 'foreign@example.test',
        },
      ]);
    }
    await merge(primary, [duplicate]);
    for (const [name, key] of refs) {
      expect(
        await instances[0].models[name].collection.countDocuments({
          tenantId,
          [key]: primary._id,
          officeId: otherOffice,
        }),
      ).toBe(1);
      expect(
        await instances[0].models[name].collection.countDocuments({
          tenantId: foreignTenant,
          [key]: duplicate._id,
        }),
      ).toBe(1);
    }
    expect(
      (await raw('Customer', duplicate._id))?.mergedIntoCustomerId,
    ).toEqual(primary._id);
    const audit = await instances[0].models.AuditLog.collection.findOne({});
    expect(audit?.userId).toEqual(ownerId);
    expect(audit?.tenantId).toEqual(tenantId);
    expect(audit?.metadata.movedReferences.appointments).toBe(1);
    expect(JSON.stringify(audit)).not.toContain('1234567890');
  });
  it('serializes competing merges of the same duplicate across API instances', async () => {
    const [a, b, duplicate] = await customers();
    const results = await Promise.allSettled([
      merge(a, [duplicate]),
      merge(b, [duplicate], 1),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      (
        results.find(
          (result) => result.status === 'rejected',
        ) as PromiseRejectedResult
      ).reason.getStatus(),
    ).toBe(409);
    expect(await instances[0].models.AuditLog.collection.countDocuments()).toBe(
      1,
    );
  });
  it('preserves fields from simultaneous merges into one primary', async () => {
    const [primary, a, b] = await customers();
    await instances[0].models.Customer.collection.updateOne(
      { _id: a._id },
      { $set: { industry: 'Clinic' } },
    );
    await instances[0].models.Customer.collection.updateOne(
      { _id: b._id },
      { $set: { company: 'Company' } },
    );
    const results = await Promise.allSettled([
      merge(primary, [a]),
      merge(primary, [b], 1),
    ]);
    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    expect(await raw('Customer', primary._id)).toMatchObject({
      industry: 'Clinic',
      company: 'Company',
    });
  });
  it('rejects contact collisions and rolls back all customer claims', async () => {
    const [primary, duplicate] = await customers(2);
    await instances[0].models.Contact.collection.insertMany(
      [primary, duplicate].map((customer) => ({
        tenantId,
        officeId,
        customerId: customer._id,
        email: 'same@example.test',
      })),
    );
    await expect(merge(primary, [duplicate])).rejects.toMatchObject({
      status: 409,
    });
    expect((await raw('Customer', primary._id))?.mergeRevision).toBeUndefined();
    expect((await raw('Customer', duplicate._id))?.isActive).toBe(true);
    expect(await instances[0].models.AuditLog.collection.countDocuments()).toBe(
      0,
    );
  });
  it('validates custom fields and rolls back invalid values', async () => {
    config.fields.customers = [
      {
        key: 'score',
        label: 'Score',
        type: 'number',
        visible: true,
        required: false,
        searchable: true,
        order: 0,
      },
    ];
    const [primary, duplicate] = await customers(2);
    await instances[0].models.Customer.collection.updateOne(
      { _id: duplicate._id },
      { $set: { customFields: { score: 'invalid' } } },
    );
    await expect(merge(primary, [duplicate])).rejects.toMatchObject({
      status: 400,
    });
    expect((await raw('Customer', duplicate._id))?.isActive).toBe(true);
  });
  it('preserves retired fields and gives the primary value precedence', async () => {
    const [primary, duplicate] = await customers(2);
    await instances[0].models.Customer.collection.updateOne(
      { _id: primary._id },
      { $set: { customFields: { legacy: 'primary' } } },
    );
    await instances[0].models.Customer.collection.updateOne(
      { _id: duplicate._id },
      { $set: { customFields: { legacy: 'duplicate', retired: 'retained' } } },
    );
    await merge(primary, [duplicate]);
    expect((await raw('Customer', primary._id))?.customFields).toEqual({
      legacy: 'primary',
      retired: 'retained',
    });
  });
  it('keeps source-lead uniqueness and resolves successive merges to the live customer', async () => {
    const [a, b, converted] = await customers();
    const sourceLeadId = new Types.ObjectId();
    await instances[0].models.Lead.collection.insertOne({
      _id: sourceLeadId,
      tenantId,
      officeId,
      name: 'Source',
    });
    await instances[0].models.Customer.collection.updateOne(
      { _id: converted._id },
      { $set: { sourceLeadId } },
    );
    await merge(a, [converted]);
    await merge(b, [a]);
    expect(
      (
        await scoped(() =>
          instances[0].service.findBySourceLeadId(String(sourceLeadId)),
        )
      )?._id,
    ).toEqual(b._id);
    expect((await raw('Customer', converted._id))?.sourceLeadId).toEqual(
      sourceLeadId,
    );
  });
  it('rejects combining different lead conversions even after earlier merges', async () => {
    const [a, b, converted] = await customers();
    for (const customer of [b, converted])
      await instances[0].models.Customer.collection.updateOne(
        { _id: customer._id },
        { $set: { sourceLeadId: new Types.ObjectId() } },
      );
    await merge(a, [converted]);
    await expect(merge(b, [a])).rejects.toMatchObject({ status: 409 });
  });
  it('rejects foreign-company and foreign-office customers', async () => {
    const [primary, duplicate] = await customers(2);
    await instances[0].models.Customer.collection.updateOne(
      { _id: duplicate._id },
      { $set: { tenantId: foreignTenant } },
    );
    await expect(merge(primary, [duplicate])).rejects.toMatchObject({
      status: 404,
    });
    await instances[0].models.Customer.collection.updateOne(
      { _id: duplicate._id },
      { $set: { tenantId, officeId: otherOffice } },
    );
    await expect(merge(primary, [duplicate])).rejects.toMatchObject({
      status: 404,
    });
  });
  it('rejects restricted actors merging customers owned by someone else', async () => {
    const [primary, duplicate] = await customers(2);
    await expect(
      merge(primary, [duplicate], 0, {
        userId: String(new Types.ObjectId()),
        permissions: [],
      }),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('prevents archived duplicates from being edited or reused', async () => {
    const [primary, duplicate] = await customers(2);
    await merge(primary, [duplicate]);
    await expect(merge(primary, [duplicate])).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      scoped(() =>
        instances[0].service.update(
          String(duplicate._id),
          { isActive: true },
          actor,
        ),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('rejects the primary as a duplicate regardless of ObjectId letter case', async () => {
    const [primary] = await customers(1);
    await expect(
      scoped(() =>
        instances[0].service.mergeCustomers(
          String(primary._id),
          [String(primary._id).toUpperCase()],
          actor,
        ),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect((await raw('Customer', primary._id))?.isActive).toBe(true);
  });
  it('serializes audited edits with merges without losing merged custom fields', async () => {
    const [primary, duplicate] = await customers(2);
    await instances[0].models.Customer.collection.updateOne(
      { _id: duplicate._id },
      { $set: { customFields: { historical: 'keep' } } },
    );
    const customization = (instances[1].service as any).customization;
    const original = customization.validateValues;
    let release!: () => void;
    let markRead!: () => void;
    const read = new Promise<void>((resolve) => {
      markRead = resolve;
    });
    const pause = new Promise<void>((resolve) => {
      release = resolve;
    });
    customization.validateValues = async (...args: any[]) => {
      markRead();
      await pause;
      return original.apply(customization, args);
    };
    const edit = scoped(() =>
      instances[1].service.update(
        String(primary._id),
        { customFields: {} },
        actor,
      ),
    );
    try {
      await read;
      const merging = merge(primary, [duplicate]);
      release();
      await Promise.all([edit, merging]);
      expect((await raw('Customer', primary._id))?.customFields).toEqual({
        historical: 'keep',
      });
    } finally {
      release();
      customization.validateValues = original;
    }
  });
  it('retains archived conversion records when deletion is requested', async () => {
    const [primary, duplicate] = await customers(2);
    await merge(primary, [duplicate]);
    await expect(
      scoped(() => instances[0].service.delete(String(duplicate._id), actor)),
    ).rejects.toMatchObject({ status: 409 });
    expect(await raw('Customer', duplicate._id)).not.toBeNull();
  });
  it('rolls back all links and records when audit persistence fails', async () => {
    const [primary, duplicate] = await customers(2);
    const service = instances[0].service as any;
    const original = service.auditLogs;
    service.auditLogs = {
      create: async () => {
        throw new Error('Audit unavailable');
      },
    };
    try {
      await expect(merge(primary, [duplicate])).rejects.toThrow(
        'Audit unavailable',
      );
    } finally {
      service.auditLogs = original;
    }
    expect((await raw('Customer', duplicate._id))?.isActive).toBe(true);
    expect((await raw('Customer', primary._id))?.mergeRevision).toBeUndefined();
  });
});
