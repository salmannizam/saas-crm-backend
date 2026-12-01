import mongoose, { Connection, Model, Types } from 'mongoose';
import { installTenantIsolation } from '../common/tenancy/tenant-isolation.plugin';
import { runWithTenant } from '../common/tenancy/tenant-context';
import { AccountSchema } from '../identity/schemas/account.schema';
import { CustomerSchema } from '../customers/schemas/customer.schema';
import { UserSchema } from '../users/schemas/user.schema';
import { OfficeSchema } from '../offices/schemas/office.schema';
import { TaskSchema } from '../tasks/schemas/task.schema';
import { ClinicAvailabilitySchema } from './schemas/clinic-availability.schema';
import { ClinicAppointmentSchema } from './schemas/clinic-appointment.schema';
import { PropertySchema } from './schemas/property.schema';
import { BuyerRequirementSchema } from './schemas/buyer-requirement.schema';
import { SiteVisitSchema } from './schemas/site-visit.schema';

// Opt in using a dedicated test MongoDB instance. Each run owns a new database,
// and teardown drops only that generated database, never the application database.
const testUri = process.env.CRM_ISOLATION_TEST_URI;
const integration = testUri ? describe : describe.skip;
const definitions = [
  ['ClinicAvailability', ClinicAvailabilitySchema],
  ['ClinicAppointment', ClinicAppointmentSchema],
  ['Property', PropertySchema],
  ['BuyerRequirement', BuyerRequirementSchema],
  ['SiteVisit', SiteVisitSchema],
] as const;

integration('industry isolation with real MongoDB', () => {
  let connection: Connection;
  const databaseName = `crm_industry_isolation_${new Types.ObjectId()}`;
  const companies = [new Types.ObjectId(), new Types.ObjectId()];
  const models: Record<string, Model<any>> = {};
  const fixtures: Array<{
    user: any;
    customer: any;
    office: any;
    otherOffice: any;
    property: any;
    records: Record<string, any>;
  }> = [];
  const inCompany = <T>(index: number, operation: () => T) =>
    runWithTenant(
      { tenantId: String(companies[index]), allOffices: true },
      operation,
    );

  beforeAll(async () => {
    connection = mongoose.createConnection(testUri!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 3000,
    });
    installTenantIsolation(connection);
    await connection.asPromise();
    models.Account = connection.model('Account', AccountSchema.clone());
    models.User = connection.model('User', UserSchema.clone());
    models.Customer = connection.model('Customer', CustomerSchema.clone());
    models.Office = connection.model('Office', OfficeSchema.clone());
    models.Task = connection.model('Task', TaskSchema.clone());
    for (const [name, schema] of definitions)
      models[name] = connection.model(name, schema.clone());
    await Promise.all(Object.values(models).map((model) => model.init()));

    for (let index = 0; index < companies.length; index++) {
      await inCompany(index, async () => {
        const account = await models.Account.create({
          email: `fixture-${index}@example.test`,
          passwordHash: 'test-only-unused-hash',
        });
        const user = await models.User.create({
          accountId: account._id,
          firstName: 'Fixture',
        });
        const office = await models.Office.create({
          name: 'Main office',
          code: 'MAIN',
        });
        const otherOffice = await models.Office.create({
          name: 'Other office',
          code: 'OTHER',
        });
        const customer = await models.Customer.create({
          name: 'Fixture customer',
          phone: '123456789',
          ownerId: user._id,
          officeId: office._id,
        });
        const property = await models.Property.create({
          title: 'Matching property',
          listingType: 'SALE',
          price: 100,
          currency: 'INR',
          propertyType: 'Apartment',
          address: 'Test address',
          city: 'Test city',
          ownerId: user._id,
          createdBy: user._id,
          officeId: office._id,
        });
        const records = {
          Property: property,
          ClinicAvailability: await models.ClinicAvailability.findOneAndUpdate(
            { practitionerId: user._id, dayOfWeek: 1 },
            { $set: { startTime: '09:00', endTime: '17:00', timeZone: 'UTC' } },
            { upsert: true, returnDocument: 'after', runValidators: true },
          ),
          ClinicAppointment: await models.ClinicAppointment.create({
            patientId: customer._id,
            practitionerId: user._id,
            startsAt: '2026-10-12T10:00:00Z',
            endsAt: '2026-10-12T10:30:00Z',
            createdBy: user._id,
            officeId: office._id,
          }),
          BuyerRequirement: await models.BuyerRequirement.create({
            customerId: customer._id,
            listingType: 'SALE',
            city: 'Test city',
            minPrice: 50,
            maxPrice: 150,
            currency: 'INR',
            ownerId: user._id,
            createdBy: user._id,
            officeId: office._id,
          }),
          SiteVisit: await models.SiteVisit.create({
            propertyId: property._id,
            customerId: customer._id,
            agentId: user._id,
            startsAt: '2026-10-12T11:00:00Z',
            endsAt: '2026-10-12T11:30:00Z',
            createdBy: user._id,
            officeId: office._id,
          }),
        };
        fixtures.push({
          user,
          customer,
          office,
          otherOffice,
          property,
          records,
        });
      });
    }
  }, 15000);

  afterAll(async () => {
    if (connection?.readyState === 1 && connection.name === databaseName)
      await connection.dropDatabase();
    if (connection) await connection.close();
  });

  describe.each(definitions.map(([name]) => name))('%s', (name) => {
    it('stamps required tenant ownership on creation or upsert and creates tenant indexes', () => {
      for (let index = 0; index < fixtures.length; index++)
        expect(String(fixtures[index].records[name].get('tenantId'))).toBe(
          String(companies[index]),
        );
      expect(models[name].schema.path('tenantId').isRequired).toBe(true);
      expect(
        models[name].schema.indexes().every(([keys]) => 'tenantId' in keys),
      ).toBe(true);
    });

    it('limits reads, counts, distinct and aggregates to the active company', async () => {
      await inCompany(0, async () => {
        const ownId = fixtures[0].records[name]._id;
        expect(
          (await models[name].find()).map((item) => String(item._id)),
        ).toEqual([String(ownId)]);
        expect(await models[name].countDocuments()).toBe(1);
        expect((await models[name].distinct('_id')).map(String)).toEqual([
          String(ownId),
        ]);
        expect(await models[name].aggregate([{ $count: 'count' }])).toEqual([
          { count: 1 },
        ]);
        expect(
          await models[name].findById(fixtures[1].records[name]._id),
        ).toBeNull();
      });
    });

    it('cannot update or delete another company record, or forge company ownership', async () => {
      await inCompany(0, async () => {
        const foreignId = fixtures[1].records[name]._id;
        expect(
          (
            await models[name].updateOne(
              { _id: foreignId },
              { $set: { createdAt: new Date() } },
            )
          ).matchedCount,
        ).toBe(0);
        expect(
          (await models[name].deleteOne({ _id: foreignId })).deletedCount,
        ).toBe(0);
        await expect(
          models[name].find({ tenantId: companies[1] }),
        ).rejects.toThrow('Tenant filter');
        await expect(
          models[name].updateOne({}, { $set: { tenantId: companies[1] } }),
        ).rejects.toThrow('different tenant');
        await expect(
          models[name].updateOne({}, { $unset: { tenantId: '' } }),
        ).rejects.toThrow('Tenant ownership');
        await expect(
          models[name].bulkWrite([{ deleteMany: { filter: {} } }]),
        ).rejects.toThrow('bulkWrite');
        await expect(fixtures[1].records[name].save()).rejects.toThrow(
          'different tenant',
        );
      });
      expect(
        await inCompany(1, () => models[name].countDocuments().exec()),
      ).toBe(1);
    });

    it('rejects operations without company context instead of returning global records', async () => {
      await expect(models[name].find()).rejects.toThrow(
        'Company context is required',
      );
      await expect(
        models[name].updateMany({}, { $set: { createdAt: new Date() } }),
      ).rejects.toThrow('Company context is required');
      await expect(models[name].deleteMany({})).rejects.toThrow(
        'Company context is required',
      );
      await expect(
        models[name].aggregate([{ $count: 'count' }]),
      ).rejects.toThrow('Company context is required');
      await expect(
        models[name].create(fixtures[0].records[name].toObject()),
      ).rejects.toThrow('Company context is required');
      await expect(
        models[name].insertMany([fixtures[0].records[name].toObject()]),
      ).rejects.toThrow('Company context is required');
      await expect(
        models[name].bulkWrite([{ deleteMany: { filter: {} } }]),
      ).rejects.toThrow('Company context is required');
    });

    it('rejects cross-company references and forged inserts', async () => {
      await inCompany(0, async () => {
        const source = fixtures[0].records[name].toObject();
        source._id = new Types.ObjectId();
        const reference =
          name === 'ClinicAvailability' || name === 'ClinicAppointment'
            ? 'practitionerId'
            : name === 'Property' || name === 'BuyerRequirement'
              ? 'ownerId'
              : 'propertyId';
        source[reference] =
          reference === 'propertyId'
            ? fixtures[1].property._id
            : fixtures[1].user._id;
        await expect(models[name].create(source)).rejects.toThrow(
          `${reference} is unavailable`,
        );
        await expect(
          models[name].updateOne(
            { _id: fixtures[0].records[name]._id },
            { $set: { [reference]: source[reference] } },
          ),
        ).rejects.toThrow(`${reference} is unavailable`);
        await expect(
          models[name].insertMany([{ ...source, tenantId: companies[1] }]),
        ).rejects.toThrow('different tenant');
      });
    });
  });

  it.each(['ClinicAppointment', 'Property', 'BuyerRequirement', 'SiteVisit'])(
    '%s enforces assigned office access',
    async (name) => {
      const scope = {
        tenantId: String(companies[0]),
        allOffices: false,
        officeIds: [String(fixtures[0].otherOffice._id)],
      };
      await runWithTenant(scope, async () => {
        expect(await models[name].find()).toEqual([]);
        expect(await models[name].aggregate([{ $count: 'count' }])).toEqual([]);
        expect(
          (await models[name].deleteOne({ _id: fixtures[0].records[name]._id }))
            .deletedCount,
        ).toBe(0);
        await expect(fixtures[0].records[name].save()).rejects.toThrow(
          'Office is outside',
        );
      });
      await runWithTenant(
        { ...scope, officeIds: [String(fixtures[0].office._id)] },
        async () => {
          expect(await models[name].countDocuments()).toBe(1);
          await expect(
            models[name].updateOne(
              {},
              { $set: { officeId: fixtures[0].otherOffice._id } },
            ),
          ).rejects.toThrow('Office is outside');
        },
      );
    },
  );

  it('property matching and populate exclude foreign company and unowned records', async () => {
    const legacyId = new Types.ObjectId();
    await models.Property.collection.insertOne({
      _id: legacyId,
      title: 'Unowned legacy record',
      status: 'AVAILABLE',
      listingType: 'SALE',
      price: 100,
      currency: 'INR',
      city: 'Test city',
    });
    await inCompany(0, async () => {
      const result = await models.Property.find({
        status: 'AVAILABLE',
        listingType: 'SALE',
        city: 'Test city',
        currency: 'INR',
        price: { $gte: 50, $lte: 150 },
      }).populate('ownerId');
      expect(result.map((item) => String(item._id))).toEqual([
        String(fixtures[0].property._id),
      ]);
      expect(String(result[0].ownerId._id)).toBe(String(fixtures[0].user._id));
      expect(await models.Property.findById(legacyId)).toBeNull();
    });
  });
});
