import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { LeadsController } from '../../leads/leads.controller';
import { CustomersController } from '../../customers/customers.controller';
import { ContactsController } from '../../contacts/contacts.controller';
import { DealsController } from '../../deals/deals.controller';
import { LeadsService } from '../../leads/leads.service';
import { CustomersService } from '../../customers/customers.service';
import { ContactsService } from '../../contacts/contacts.service';
import { DealsService } from '../../deals/deals.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ModuleEnabledGuard } from '../guards/module.guard';
import { PermissionsGuard } from '../guards/permissions.guard';
import { DEFAULT_ROLES } from '../../database/seeds/default-roles';
import { PERMISSIONS } from '../constants/permissions';
import { csvCell } from './csv-safety';

const httpDescribe =
  process.env.CRM_HTTP_TESTS === 'true' ? describe : describe.skip;

httpDescribe('CSV export permissions on actual CRM HTTP routes', () => {
  let app: INestApplication;
  const services = [
    LeadsService,
    CustomersService,
    ContactsService,
    DealsService,
  ];
  const mocks = services.map(() => ({
    exportCsv: jest.fn(async () => `${csvCell('Name')}\r\n${csvCell('=1+1')}`),
    findAll: jest.fn(async () => ({ success: true, data: [] })),
  }));
  const routes = [
    ['leads', 'lead'],
    ['customers', 'customer'],
    ['contacts', 'contact'],
    ['deals', 'deal'],
  ];
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [
        LeadsController,
        CustomersController,
        ContactsController,
        DealsController,
      ],
      providers: [
        PermissionsGuard,
        ...services.map((service, index) => ({
          provide: service,
          useValue: mocks[index],
        })),
      ],
    })
      // Isolate authorization from login and billing. The production PermissionsGuard
      // and controller metadata remain real; headers below exist only in this test app.
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          req.user = {
            userId: 'test-user',
            permissions: String(req.headers['x-test-permissions'] || '')
              .split(',')
              .filter(Boolean),
            isSuperAdmin: req.headers['x-test-platform'] === 'true',
          };
          return true;
        },
      })
      .overrideGuard(ModuleEnabledGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });
  beforeEach(() => {
    for (const mock of mocks) {
      mock.exportCsv.mockClear();
      mock.findAll.mockClear();
    }
  });
  afterAll(async () => {
    await app?.close();
  });

  describe.each(routes)('%s', (plural, entity) => {
    it('allows viewing while denying bulk export without the separate grant', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/${plural}`)
        .set('X-Test-Permissions', `${entity}.view`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/${plural}/export.csv`)
        .set('X-Test-Permissions', `${entity}.view`)
        .expect(403);
      expect(
        mocks[routes.findIndex(([route]) => route === plural)].exportCsv,
      ).not.toHaveBeenCalled();
    });
    it('allows the explicit export grant and returns a safe CSV attachment', async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/${plural}/export.csv?search=Clinic`)
        .set('X-Test-Permissions', `${entity}.view,${entity}.export`)
        .expect(200);
      expect(response.headers['content-type']).toContain('text/csv');
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="${plural}.csv"`,
      );
      expect(response.text).toBe('"Name"\r\n"\'=1+1"');
      expect(
        mocks[routes.findIndex(([route]) => route === plural)].exportCsv,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          permissions: [`${entity}.view`, `${entity}.export`],
        }),
        { search: 'Clinic' },
      );
    });
    it('does not accept a legacy wildcard or platform flag as an export grant', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/${plural}/export.csv`)
        .set('X-Test-Permissions', '*')
        .set('X-Test-Platform', 'true')
        .expect(403);
    });
    it('does not accept another module export grant', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/${plural}/export.csv`)
        .set('X-Test-Permissions', 'report.export')
        .expect(403);
    });
    it('includes the export grant in the existing platform-admin permission catalog', () => {
      expect(Object.values(PERMISSIONS)).toContain(`${entity}.export`);
      expect(DEFAULT_ROLES[0].permissions).toContain(`${entity}.export`);
    });
  });
});
