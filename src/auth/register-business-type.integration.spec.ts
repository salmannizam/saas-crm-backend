import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { Types } from 'mongoose';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { TenantsService } from '../tenants/tenants.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
import { defaultWorkspaceCustomization } from '../customization/workspace-customization';

jest.mock('bcrypt', () => ({
  hash: jest.fn(async () => 'test-password-hash'),
}));
const httpDescribe =
  process.env.CRM_HTTP_TESTS === 'true' ? describe : describe.skip;

httpDescribe(
  'signup business-type HTTP validation and preset initialization',
  () => {
    let app: INestApplication;
    const payload = () => ({
      email: 'new@example.test',
      password: 'test-password-long',
      firstName: 'New',
      companyName: 'My Company',
      companySlug: 'my-company',
    });
    const accountId = new Types.ObjectId();
    const identity = {
      findByEmail: jest.fn(async () => null),
      createAccount: jest.fn(async () => ({ _id: accountId })),
      recordSecurityEvent: jest.fn(async () => undefined),
      deleteAccount: jest.fn(async () => undefined),
    };
    const users = {
      createInitialProfile: jest.fn(async () => ({ firstName: 'New' })),
      deleteProfilesForAccount: jest.fn(async () => undefined),
    };
    const memberships = {
      assertInvitationForRegistration: jest.fn(async () => undefined),
      createOwnerMembership: jest.fn(async () => undefined),
    };
    const tenantModel = {
      db: { transaction: async (operation: () => unknown) => operation() },
      create: jest.fn(async (data: any) => ({
        ...data,
        _id: new Types.ObjectId(),
      })),
      deleteOne: jest.fn(),
    };
    const tenants = new TenantsService(
      tenantModel as any,
      { create: jest.fn() } as any,
      memberships as any,
      { initializeTenantRoles: jest.fn() } as any,
      { initializeDefault: jest.fn() } as any,
      {} as any,
      { create: jest.fn(), deleteOne: jest.fn() } as any,
    );
    const service = new AuthService(
      {} as any,
      {} as any,
      users as any,
      identity as any,
      memberships as any,
      tenants,
      {} as any,
      {} as any,
    );
    beforeAll(async () => {
      const module = await Test.createTestingModule({
        controllers: [AuthController],
        providers: [
          { provide: AuthService, useValue: service },
          { provide: UsersService, useValue: users },
        ],
      })
        // Only throttling/auth adapters and persistence are controlled; the actual
        // controller, DTO, registration and company initialization code remain real.
        .overrideGuard(RateLimitGuard)
        .useValue({ canActivate: () => true })
        .overrideGuard(JwtAuthGuard)
        .useValue({ canActivate: () => true })
        .compile();
      app = module.createNestApplication();
      app.setGlobalPrefix('api/v1');
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          transform: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.init();
    });
    beforeEach(() => jest.clearAllMocks());
    afterAll(async () => {
      await app?.close();
    });

    it.each(['general', 'sales', 'real_estate', 'clinic'] as const)(
      'initializes the full editable %s preset through /auth/register',
      async (businessType) => {
        await request(app.getHttpServer())
          .post('/api/v1/auth/register')
          .send({ ...payload(), businessType })
          .expect(201);
        expect(tenantModel.create).toHaveBeenCalledWith(
          expect.objectContaining({
            settings: expect.objectContaining({
              customization: defaultWorkspaceCustomization(businessType),
            }),
          }),
        );
        expect(memberships.createOwnerMembership).toHaveBeenCalledWith(
          expect.any(String),
          String(accountId),
        );
      },
    );
    it('uses General CRM when an older client omits the selection', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send(payload())
        .expect(201);
      expect(tenantModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          settings: expect.objectContaining({
            customization: defaultWorkspaceCustomization('general'),
          }),
        }),
      );
    });
    it.each(['unsupported', 'CLINIC', '', 123, {}, ['clinic']])(
      'rejects malformed selection %j before creating an account',
      async (businessType) => {
        const response = await request(app.getHttpServer())
          .post('/api/v1/auth/register')
          .send({ ...payload(), businessType })
          .expect(400);
        expect(response.body.message.join(' ')).toContain('businessType');
        expect(identity.createAccount).not.toHaveBeenCalled();
        expect(tenantModel.create).not.toHaveBeenCalled();
      },
    );
    it('treats a null optional selection as the default', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ ...payload(), businessType: null })
        .expect(201);
      expect(tenantModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          settings: expect.objectContaining({
            customization: defaultWorkspaceCustomization('general'),
          }),
        }),
      );
    });
    it('leaves the invited company preset untouched', async () => {
      const invitationToken = 'a'.repeat(64);
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          email: 'new@example.test',
          password: 'test-password-long',
          firstName: 'New',
          invitationToken,
          businessType: 'clinic',
        })
        .expect(201);
      expect(memberships.assertInvitationForRegistration).toHaveBeenCalledWith(
        invitationToken,
        'new@example.test',
      );
      expect(tenantModel.create).not.toHaveBeenCalled();
    });
  },
);
