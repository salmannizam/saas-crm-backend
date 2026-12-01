import { TenantSchema } from '../tenants/schemas/tenant.schema';
import mongoose, { Connection, Model, Types } from 'mongoose';
import { NotFoundException } from '@nestjs/common';
import { installTenantIsolation } from '../common/tenancy/tenant-isolation.plugin';
import { runWithTenant } from '../common/tenancy/tenant-context';
import { PERMISSIONS } from '../common/constants/permissions';
import { AccountSchema } from '../identity/schemas/account.schema';
import { UserSchema } from '../users/schemas/user.schema';
import { OfficeSchema } from '../offices/schemas/office.schema';
import { CustomerSchema } from '../customers/schemas/customer.schema';
import { ClinicAvailabilitySchema } from './schemas/clinic-availability.schema';
import { ClinicAppointmentSchema } from './schemas/clinic-appointment.schema';
import { PropertySchema } from './schemas/property.schema';
import { BuyerRequirementSchema } from './schemas/buyer-requirement.schema';
import { SiteVisitSchema } from './schemas/site-visit.schema';
import { BookingLockSchema } from './schemas/booking-lock.schema';
import { IndustryService } from './industry.service';

const testUri = process.env.CRM_ISOLATION_TEST_URI;
const integration = testUri ? describe : describe.skip;

integration('booking concurrency on a real MongoDB replica set', () => {
  const databaseName = `crm_booking_concurrency_${new Types.ObjectId()}`;
  const tenants = [new Types.ObjectId(), new Types.ObjectId()];
  const connections: Connection[] = [];
  const modelSets: Array<Record<string, Model<any>>> = [];
  const services: IndustryService[] = [];
  const fixtures: any[] = [];
  let businessType = 'clinic';
  const inCompany = <T>(
    index: number,
    work: () => T,
    office?: Types.ObjectId,
  ) =>
    runWithTenant(
      {
        tenantId: String(tenants[index]),
        allOffices: !office,
        officeIds: office ? [String(office)] : [],
      },
      work,
    );
  const appointment = (index = 0, from = '09:00', to = '10:00') => ({
    patientId: String(fixtures[index].patients[0]._id),
    practitionerId: String(fixtures[index].users[0]._id),
    startsAt: `2026-10-12T${from}:00Z`,
    endsAt: `2026-10-12T${to}:00Z`,
    timeZone: 'UTC',
  });
  const visit = (agent = 0, property = 0, from = '09:00', to = '10:00') => ({
    customerId: String(fixtures[0].patients[0]._id),
    agentId: String(fixtures[0].users[agent]._id),
    propertyId: String(fixtures[0].properties[property]._id),
    startsAt: `2026-10-12T${from}:00Z`,
    endsAt: `2026-10-12T${to}:00Z`,
  });
  const winnerCount = (results: PromiseSettledResult<unknown>[]) =>
    results.filter((result) => result.status === 'fulfilled').length;
  const assertConflict = (results: PromiseSettledResult<unknown>[]) => {
    for (const result of results)
      if (result.status === 'rejected')
        expect(result.reason.getStatus()).toBe(409);
  };

  beforeAll(async () => {
    mongoose.set('transactionAsyncLocalStorage', true);
    // Separate connections/services simulate independent API instances, sharing only MongoDB.
    for (let instance = 0; instance < 2; instance++) {
      const connection = mongoose.createConnection(testUri!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 3000,
      });
      installTenantIsolation(connection);
      await connection.asPromise();
      connections.push(connection);
      const hello = await connection.db!.admin().command({ hello: 1 });
      if (!hello.setName && hello.msg !== 'isdbgrid')
        throw new Error(
          'Booking tests require a dedicated MongoDB replica set',
        );
      const models: Record<string, Model<any>> = {};
      for (const [name, schema] of [
        ['Account', AccountSchema],
        ['User', UserSchema],
        ['Office', OfficeSchema],
        ['Customer', CustomerSchema],
        ['ClinicAvailability', ClinicAvailabilitySchema],
        ['ClinicAppointment', ClinicAppointmentSchema],
        ['Property', PropertySchema],
        ['BuyerRequirement', BuyerRequirementSchema],
        ['SiteVisit', SiteVisitSchema],
        ['BookingLock', BookingLockSchema],
        ['Tenant', TenantSchema],
      ] as const)
        models[name] = connection.model(name, schema.clone());
      await Promise.all(Object.values(models).map((model) => model.init()));
      modelSets.push(models);
      const customers = {
        findOne: async (id: string) => {
          const data = await models.Customer.findById(id).exec();
          if (!data) throw new NotFoundException('Customer not found');
          return { data };
        },
      };
      const users = {
        assertActiveTenantMember: async (id: string) => {
          const found = await models.User.findOne({
            _id: id,
            isActive: true,
          }).exec();
          if (!found) throw new Error('Active company member unavailable');
          return found;
        },
      };
      services.push(
        new IndustryService(
          models.ClinicAvailability,
          models.ClinicAppointment,
          models.Property,
          models.BuyerRequirement,
          models.SiteVisit,
          { get: async () => ({ businessType }) } as any,
          customers as any,
          users as any,
          {} as any,
          { log: async () => undefined } as any,
          connection,
          models.BookingLock,
          models.Tenant,
        ),
      );
    }
    for (let company = 0; company < 2; company++)
      await inCompany(company, async () => {
        const models = modelSets[0];
        await models.Tenant.create({
          _id: tenants[company],
          name: `Company ${company}`,
          ownerAccountId: new Types.ObjectId(),
          slug: `company-${company}`,
          status: 'active',
        });
        const offices = await models.Office.create([
          { name: 'Main', code: 'MAIN' },
          { name: 'Branch', code: 'BRANCH' },
        ]);
        const users: any[] = [];
        for (let actor = 0; actor < 2; actor++) {
          const account = await models.Account.create({
            email: `booking-${company}-${actor}@example.test`,
            passwordHash: 'unused-test-hash',
          });
          users.push(
            await models.User.create({
              firstName: 'Practitioner',
              accountId: account._id,
            }),
          );
          await models.ClinicAvailability.create({
            practitionerId: users[actor]._id,
            dayOfWeek: 1,
            startTime: '08:00',
            endTime: '18:00',
            timeZone: 'UTC',
          });
        }
        const patients = await models.Customer.create(
          offices.map((office, i) => ({
            name: `Patient ${i}`,
            phone: `123450${company}${i}`,
            ownerId: users[0]._id,
            createdBy: users[0]._id,
            officeId: office._id,
          })),
        );
        const properties = await models.Property.create(
          offices.map((office, i) => ({
            title: `Property ${i}`,
            listingType: 'SALE',
            price: 100,
            propertyType: 'Flat',
            address: 'Fixture address',
            city: 'Fixture city',
            currency: 'INR',
            ownerId: users[0]._id,
            createdBy: users[0]._id,
            officeId: office._id,
          })),
        );
        fixtures.push({
          offices,
          users,
          patients,
          properties,
          actor: {
            userId: String(users[0]._id),
            tenantId: String(tenants[company]),
            permissions: [PERMISSIONS.RECORD_ACCESS_ALL],
            canViewHierarchy: false,
          },
        });
      });
  }, 20000);

  beforeEach(async () => {
    businessType = 'clinic';
    for (let company = 0; company < 2; company++)
      await inCompany(company, async () => {
        for (const name of ['ClinicAppointment', 'SiteVisit', 'BookingLock'])
          await modelSets[0][name].deleteMany({});
        await modelSets[0].Property.updateMany(
          {},
          { $set: { status: 'AVAILABLE' } },
        );
        await modelSets[0].ClinicAvailability.updateMany(
          {},
          { $set: { isActive: true, startTime: '08:00', endTime: '18:00' } },
        );
      });
  });

  afterAll(async () => {
    if (
      connections[0]?.readyState === 1 &&
      connections[0].name === databaseName
    )
      await connections[0].dropDatabase();
    await Promise.all(connections.map((connection) => connection.close()));
  });

  it('allows only one of five simultaneous overlapping appointment requests', async () => {
    const results = await inCompany(0, () =>
      Promise.allSettled(
        Array.from({ length: 5 }, (_, i) =>
          services[i % 2].createAppointment(appointment(), fixtures[0].actor),
        ),
      ),
    );
    expect(winnerCount(results)).toBe(1);
    assertConflict(results);
    await inCompany(0, async () => {
      expect(await modelSets[0].ClinicAppointment.countDocuments()).toBe(1);
      expect(await modelSets[0].BookingLock.countDocuments()).toBe(1);
    });
  });

  it('allows adjacent appointment slots and rejects partial overlaps', async () => {
    await inCompany(0, async () => {
      const results = await Promise.allSettled([
        services[0].createAppointment(appointment(), fixtures[0].actor),
        services[1].createAppointment(
          appointment(0, '10:00', '11:00'),
          fixtures[0].actor,
        ),
      ]);
      expect(winnerCount(results)).toBe(2);
      await expect(
        services[1].createAppointment(
          appointment(0, '09:30', '10:30'),
          fixtures[0].actor,
        ),
      ).rejects.toMatchObject({ status: 409 });
    });
  });

  it('serializes two different appointments being rescheduled to one slot', async () => {
    await inCompany(0, async () => {
      const first = await services[0].createAppointment(
        appointment(0, '08:00', '09:00'),
        fixtures[0].actor,
      );
      const second = await services[0].createAppointment(
        appointment(0, '11:00', '12:00'),
        fixtures[0].actor,
      );
      const results = await Promise.allSettled([
        services[0].rescheduleAppointment(
          String(first.data._id),
          appointment(),
          fixtures[0].actor,
        ),
        services[1].rescheduleAppointment(
          String(second.data._id),
          appointment(),
          fixtures[0].actor,
        ),
      ]);
      expect(winnerCount(results)).toBe(1);
      assertConflict(results);
      expect(
        await modelSets[0].ClinicAppointment.countDocuments({
          startsAt: new Date(appointment().startsAt),
        }),
      ).toBe(1);
    });
  });

  it('serializes appointment creation against rescheduling into the same slot', async () => {
    await inCompany(0, async () => {
      const previous = await services[0].createAppointment(
        appointment(0, '11:00', '12:00'),
        fixtures[0].actor,
      );
      const results = await Promise.allSettled([
        services[0].rescheduleAppointment(
          String(previous.data._id),
          appointment(),
          fixtures[0].actor,
        ),
        services[1].createAppointment(appointment(), fixtures[0].actor),
      ]);
      expect(winnerCount(results)).toBe(1);
      assertConflict(results);
    });
  });

  it('does not resurrect an appointment during concurrent cancellation and rescheduling', async () => {
    await inCompany(0, async () => {
      const previous = await services[0].createAppointment(
        appointment(),
        fixtures[0].actor,
      );
      await Promise.allSettled([
        services[0].rescheduleAppointment(
          String(previous.data._id),
          appointment(0, '11:00', '12:00'),
          fixtures[0].actor,
        ),
        services[1].changeAppointmentStatus(
          String(previous.data._id),
          'CANCELLED',
          fixtures[0].actor,
        ),
      ]);
      expect(
        (await modelSets[0].ClinicAppointment.findById(previous.data._id))
          .status,
      ).toBe('CANCELLED');
      await expect(
        services[0].createAppointment(appointment(), fixtures[0].actor),
      ).resolves.toBeDefined();
    });
  });

  it('detects practitioner occupancy across offices even for an office-restricted actor', async () => {
    const branchInput = {
      ...appointment(),
      patientId: String(fixtures[0].patients[1]._id),
    };
    await inCompany(
      0,
      () => services[0].createAppointment(branchInput, fixtures[0].actor),
      fixtures[0].offices[1]._id,
    );
    await inCompany(
      0,
      () =>
        expect(
          services[1].createAppointment(appointment(), fixtures[0].actor),
        ).rejects.toMatchObject({ status: 409 }),
      fixtures[0].offices[0]._id,
    );
  });

  it('keeps different practitioners and companies independent', async () => {
    const secondPractitioner = {
      ...appointment(),
      practitionerId: String(fixtures[0].users[1]._id),
    };
    const results = await Promise.allSettled([
      inCompany(0, () =>
        services[0].createAppointment(appointment(), fixtures[0].actor),
      ),
      inCompany(0, () =>
        services[1].createAppointment(secondPractitioner, fixtures[0].actor),
      ),
      inCompany(1, () =>
        services[1].createAppointment(appointment(1), fixtures[1].actor),
      ),
    ]);
    expect(winnerCount(results)).toBe(3);
  });

  it('rolls back booking writes and lock revisions on failure, then permits a retry', async () => {
    await inCompany(0, async () => {
      const models = modelSets[0];
      const create = models.ClinicAppointment.create.bind(
        models.ClinicAppointment,
      );
      const spy = jest
        .spyOn(models.ClinicAppointment, 'create')
        .mockImplementationOnce(async (input: any) => {
          await create(input);
          throw new Error('Injected booking write failure');
        });
      try {
        await expect(
          services[0].createAppointment(appointment(), fixtures[0].actor),
        ).rejects.toThrow('Injected');
      } finally {
        spy.mockRestore();
      }
      expect(await models.ClinicAppointment.countDocuments()).toBe(0);
      expect((await models.BookingLock.findOne()).revision).toBe(0);
      await expect(
        services[1].createAppointment(appointment(), fixtures[0].actor),
      ).resolves.toBeDefined();
    });
  });

  it('allows only one simultaneous site visit for the same agent across different properties', async () => {
    businessType = 'real_estate';
    const results = await inCompany(0, () =>
      Promise.allSettled([
        services[0].createSiteVisit(visit(0, 0), fixtures[0].actor),
        services[1].createSiteVisit(visit(0, 1), fixtures[0].actor),
      ]),
    );
    expect(winnerCount(results)).toBe(1);
    assertConflict(results);
  });

  it('allows only one simultaneous site visit for the same property across different agents', async () => {
    businessType = 'real_estate';
    const results = await inCompany(0, () =>
      Promise.allSettled([
        services[0].createSiteVisit(visit(0, 0), fixtures[0].actor),
        services[1].createSiteVisit(visit(1, 0), fixtures[0].actor),
      ]),
    );
    expect(winnerCount(results)).toBe(1);
    assertConflict(results);
  });

  it('allows nonoverlapping visits and independent agent/property pairs', async () => {
    businessType = 'real_estate';
    const results = await inCompany(0, () =>
      Promise.allSettled([
        services[0].createSiteVisit(visit(0, 0), fixtures[0].actor),
        services[1].createSiteVisit(
          visit(0, 0, '10:00', '11:00'),
          fixtures[0].actor,
        ),
        services[1].createSiteVisit(visit(1, 1), fixtures[0].actor),
      ]),
    );
    expect(winnerCount(results)).toBe(3);
  });

  it('cancels a site visit without leaving a stale reservation', async () => {
    businessType = 'real_estate';
    await inCompany(0, async () => {
      const previous = await services[0].createSiteVisit(
        visit(),
        fixtures[0].actor,
      );
      await services[1].changeSiteVisitStatus(
        String(previous.data._id),
        'CANCELLED',
        fixtures[0].actor,
      );
      await expect(
        services[0].createSiteVisit(visit(), fixtures[0].actor),
      ).resolves.toBeDefined();
    });
  });

  it('checks property availability under the same transaction fence as booking', async () => {
    businessType = 'real_estate';
    await inCompany(0, async () => {
      await services[0].setPropertyStatus(
        String(fixtures[0].properties[0]._id),
        'SOLD',
        fixtures[0].actor,
      );
      await expect(
        services[1].createSiteVisit(visit(), fixtures[0].actor),
      ).rejects.toMatchObject({ status: 409 });
    });
  });

  it('rereads a property that is sold after a booking request has begun', async () => {
    businessType = 'real_estate';
    await inCompany(0, async () => {
      let reached!: () => void;
      let resume!: () => void;
      const waiting = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const released = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const customers = (services[0] as any).customers;
      const original = customers.findOne.bind(customers);
      const spy = jest
        .spyOn(customers, 'findOne')
        .mockImplementationOnce(async (...args: unknown[]) => {
          const result = await original(...args);
          reached();
          await released;
          return result;
        });
      const pending = services[0].createSiteVisit(visit(), fixtures[0].actor);
      try {
        await waiting;
        await services[1].setPropertyStatus(
          String(fixtures[0].properties[0]._id),
          'SOLD',
          fixtures[0].actor,
        );
      } finally {
        resume();
        spy.mockRestore();
      }
      await expect(pending).rejects.toMatchObject({ status: 409 });
      expect(await modelSets[0].SiteVisit.countDocuments()).toBe(0);
    });
  });

  it('detects agent conflicts across offices without exposing the other office visit', async () => {
    businessType = 'real_estate';
    await inCompany(
      0,
      () => services[0].createSiteVisit(visit(0, 0), fixtures[0].actor),
      fixtures[0].offices[0]._id,
    );
    await inCompany(
      0,
      async () => {
        expect(
          (await services[1].listSiteVisits({}, fixtures[0].actor)).data,
        ).toHaveLength(0);
        await expect(
          services[1].createSiteVisit(
            { ...visit(0, 1), customerId: String(fixtures[0].patients[1]._id) },
            fixtures[0].actor,
          ),
        ).rejects.toMatchObject({ status: 409 });
      },
      fixtures[0].offices[1]._id,
    );
  });

  it('keeps resource lock records tenant-scoped and requires company context', async () => {
    await inCompany(0, () =>
      services[0].createAppointment(appointment(), fixtures[0].actor),
    );
    await inCompany(1, async () => {
      expect(await modelSets[1].BookingLock.countDocuments()).toBe(0);
      await expect(
        modelSets[1].BookingLock.find({ tenantId: tenants[0] }),
      ).rejects.toThrow('Tenant filter');
    });
    await expect(modelSets[0].BookingLock.find()).rejects.toThrow(
      'Company context',
    );
  });
});
