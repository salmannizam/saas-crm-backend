import { EmailsService } from '../src/emails/emails.service';
import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AuditLogsService } from '../src/audit-logs/audit-logs.service';
import { Task } from '../src/tasks/schemas/task.schema';
import { TaskRemindersProcessor } from '../src/tasks/task-reminders.processor';
import { Job } from 'bullmq';
import { Test } from '@nestjs/testing';
import {
  INestApplication,
  ValidationPipe,
  ArgumentsHost,
  HttpException,
} from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import mongoose, { Connection } from 'mongoose';
import * as request from 'supertest';
import * as cookieParser from 'cookie-parser';
import { AppModule } from '../src/app.module';
import { PlatformAdminSeed } from '../src/platform/platform-admin.seed';
import { QuerySafetyPipe } from '../src/common/security/query-safety.pipe';
import { AllExceptionsFilter } from '../src/common/filters/http-exception.filter';

let unexpectedError: Error | undefined;
class DiagnosticFilter extends AllExceptionsFilter {
  catch(error: unknown, host: ArgumentsHost) {
    if (error instanceof Error && !(error instanceof HttpException))
      unexpectedError = error;
    super.catch(error, host);
  }
}

describe('Isolated CRM application workflow', () => {
  let app: INestApplication;
  let connection: Connection;

  beforeAll(async () => {
    mongoose.set('transactionAsyncLocalStorage', true);
    const fixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = fixture.createNestApplication({ rawBody: true });
    app.useLogger(false);
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new QuerySafetyPipe(),
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    app.useGlobalFilters(new DiagnosticFilter());
    await app.init();
    connection = app.get<Connection>(getConnectionToken());
    await Promise.all(
      Object.values(connection.models).map((model) => model.init()),
    );
    await app.get(PlatformAdminSeed).ensureInitialAdmin();
    await app.get(PlatformAdminSeed).ensureInitialAdmin();
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('verifies real multi-company authentication, access, auditing, reminders and industry workflows', async () => {
    const api = '/api/v1';
    const admin = request.agent(app.getHttpServer());
    await admin
      .post(`${api}/auth/login`)
      .send({
        email: process.env.PLATFORM_ADMIN_EMAIL,
        password: process.env.PLATFORM_ADMIN_PASSWORD,
      })
      .expect(201);
    expect(
      await connection
        .model('PlatformStaff')
        .countDocuments({ role: 'platform_admin' }),
    ).toBe(1);

    async function plan(
      code: string,
      industry: string | string[],
      workflows = false,
    ) {
      const created = await admin
        .post(`${api}/platform/plans`)
        .send({
          productCode: 'CRM',
          code,
          name: code,
          version: 1,
          eligibleBusinessTypes: Array.isArray(industry)
            ? industry
            : [industry],
          billingInterval: 'monthly',
          currency: 'INR',
          priceMinorUnits: 0,
          trialPolicy: { enabled: false, days: 0 },
          entitlements: [
            ...(workflows
              ? [
                  'leads',
                  'deals',
                  'invoices',
                  'quotations',
                  'emails',
                  'contacts',
                ]
              : []),
            'core',
            'dashboard',
            'customers',
            'audit_logs',
            'tasks',
            'notifications',
            'reports',
            'roles',
            'users',
            'industry',
          ].map((key) => ({ key: `crm.${key}`, type: 'feature', value: true })),
        })
        .expect(201);
      const id = created.body.data._id;
      await admin.post(`${api}/platform/plans/${id}/publish`).expect(201);
      return id;
    }
    const generalPlan = await plan('E2E_GENERAL', 'general');
    const clinicPlan = await plan('E2E_CLINIC', 'clinic');
    const estatePlan = await plan('E2E_ESTATE', 'real_estate');
    const compatiblePlan = await plan(
      'E2E_COMPATIBLE',
      ['general', 'clinic'],
      true,
    );
    const password = 'Isolated-account-password-123!';
    async function signup(name: string, businessType = 'general') {
      const agent = request.agent(app.getHttpServer());
      await agent
        .post(`${api}/auth/register`)
        .send({
          email: `${name}@example.test`,
          password,
          firstName: name,
          companyName: name,
          companySlug: name,
          businessType,
        })
        .expect(201);
      const login = await agent
        .post(`${api}/auth/login`)
        .send({ email: `${name}@example.test`, password })
        .expect(201);
      expect(login.body.data.tenantId).toBeTruthy();
      await agent.get(`${api}/auth/me`).expect(200);
      return {
        agent,
        tenantId: login.body.data.tenantId,
        accountId: login.body.data.accountId,
        userId: login.body.data.userId,
      };
    }
    const first = await signup('e2e-first');
    const second = await signup('e2e-second');
    const billing = (tenant: string) => `${api}/tenants/${tenant}/billing`;
    const contact = { name: 'Test owner', email: 'owner@example.test' };
    await first.agent.get(`${api}/customers`).expect(403);
    const catalog = await first.agent
      .get(`${billing(first.tenantId)}/plans`)
      .expect(200);
    expect(catalog.body.data.map((item: { _id: string }) => item._id)).toEqual([
      generalPlan,
      compatiblePlan,
    ]);
    await first.agent
      .post(`${billing(first.tenantId)}/subscriptions`)
      .send({ planId: clinicPlan, billingContact: contact })
      .expect(403);
    for (const company of [first, second]) {
      await company.agent
        .post(`${billing(company.tenantId)}/subscriptions`)
        .send({
          planId: company === second ? compatiblePlan : generalPlan,
          billingContact: contact,
        })
        .expect(201);
    }
    const customer = await first.agent
      .post(`${api}/customers`)
      .send({ name: 'Private customer', phone: '+12025550123' });
    if (customer.status >= 500 && unexpectedError) throw unexpectedError;
    expect(customer.status).toBe(201);
    const customerId = customer.body.data._id;
    expect(customerId).toBeTruthy();
    await first.agent.get(`${api}/customers/${customerId}`).expect(200);
    const foreign = await second.agent.get(`${api}/customers/${customerId}`);
    expect([403, 404]).toContain(foreign.status);
    await second.agent.get(`${billing(first.tenantId)}/plans`).expect(403);
    // A dashboard/report permission must not bypass missing source entitlements.
    await first.agent.get(`${api}/dashboard/stats`).expect(403);
    await first.agent.get(`${api}/reports/revenue`).expect(403);
    await first.agent.get(`${api}/dashboard/upcoming-tasks`).expect(200);
    const config = await first.agent
      .get(`${api}/settings/customization`)
      .expect(200);
    const concurrentEdits = await Promise.all([
      first.agent.put(`${api}/settings/customization`).send({
        revision: config.body.data.revision,
        labels: { customers: 'Clients' },
      }),
      first.agent.put(`${api}/settings/customization`).send({
        revision: config.body.data.revision,
        labels: { customers: 'Customers alternative' },
      }),
    ]);
    expect(concurrentEdits.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    const edited = concurrentEdits.find((response) => response.status === 200)!;
    expect(edited.body.data.businessType).toBe('general');
    await first.agent
      .put(`${api}/settings/customization`)
      .send({
        revision: config.body.data.revision,
        labels: { customers: 'Stale edit' },
      })
      .expect(409);
    const audit = await first.agent
      .get(`${api}/audit-logs?module=SETTINGS`)
      .expect(200);
    expect(
      audit.body.data.items.some(
        (item: { entityType: string }) =>
          item.entityType === 'WorkspaceCustomization',
      ),
    ).toBe(true);
    const search = await first.agent
      .get(`${api}/audit-logs`)
      .query({ search: 'WorkspaceCustomization' })
      .expect(200);
    expect(search.body.data.items.length).toBeGreaterThan(0);
    expect(
      search.body.data.items.every(
        (item: { entityType: string }) =>
          item.entityType === 'WorkspaceCustomization',
      ),
    ).toBe(true);
    const literal = await first.agent
      .get(`${api}/audit-logs`)
      .query({ search: '.*' })
      .expect(200);
    expect(literal.body.data.meta.total).toBe(0);
    const otherCompany = await second.agent
      .get(`${api}/audit-logs`)
      .query({ search: 'WorkspaceCustomization' })
      .expect(200);
    expect(otherCompany.body.data.meta.total).toBe(0);

    const rolePayload = {
      name: 'Restricted role manager',
      code: 'LIMITED_ROLE_MANAGER',
      level: 2,
      permissions: [
        'role.create',
        'role.view',
        'dashboard.view',
        'report.view',
      ],
      officeScope: 'assigned',
      canViewHierarchy: false,
    };
    const createdRole = await first.agent
      .post(`${api}/roles`)
      .send(rolePayload)
      .expect(201);
    const roleId = createdRole.body.data.id;
    await first.agent
      .put(`${api}/roles/${roleId}`)
      .send({ ...rolePayload, name: 'Updated role manager' })
      .expect(200);
    const roleAudit = await first.agent
      .get(`${api}/audit-logs`)
      .query({ module: 'ROLES', search: roleId })
      .expect(200);
    expect(
      roleAudit.body.data.items
        .map((item: { action: string }) => item.action)
        .sort(),
    ).toEqual(['CREATE', 'UPDATE']);
    await connection.model('Membership').create({
      tenantId: first.tenantId,
      accountId: second.accountId,
      status: 'active',
      roleId,
      allOffices: false,
    });
    await connection.model('User').create({
      tenantId: first.tenantId,
      accountId: second.accountId,
      firstName: 'Restricted',
      isActive: true,
    });
    await first.agent.delete(`${api}/roles/${roleId}`).expect(409);
    const restricted = request.agent(app.getHttpServer());
    await restricted
      .post(`${api}/auth/login`)
      .send({
        email: 'e2e-second@example.test',
        password,
        tenantId: first.tenantId,
      })
      .expect(201);
    await restricted.get(`${api}/dashboard/upcoming-tasks`).expect(403);
    await restricted
      .post(`${api}/roles`)
      .send({
        ...rolePayload,
        code: 'ESCALATION_ATTEMPT',
        permissions: ['lead.delete'],
      })
      .expect(403);
    expect(
      await connection.model('Role').countDocuments({
        tenantId: first.tenantId,
        code: 'ESCALATION_ATTEMPT',
      }),
    ).toBe(0);
    // Inject one audit-boundary failure; successful business/HTTP responses remain real.
    const auditService = app.get(AuditLogsService);
    const writeAudit = auditService.create.bind(auditService);
    const configFault = jest
      .spyOn(auditService, 'create')
      .mockImplementation(async (...args) => {
        if (args[0]?.entityType === 'WorkspaceCustomization')
          throw new Error('Isolated configuration audit failure');
        return writeAudit(...args);
      });
    try {
      await first.agent
        .put(`${api}/settings/customization`)
        .send({
          revision: edited.body.data.revision,
          labels: { customers: 'Must roll back' },
        })
        .expect(500);
    } finally {
      configFault.mockRestore();
    }
    const afterFailedConfig = await first.agent
      .get(`${api}/settings/customization`)
      .expect(200);
    expect(afterFailedConfig.body.data.revision).toBe(
      edited.body.data.revision,
    );
    expect(afterFailedConfig.body.data.labels).toEqual(edited.body.data.labels);

    const fault = jest
      .spyOn(auditService, 'create')
      .mockImplementation(async (...args) => {
        if (
          args[0]?.module === 'ROLES' &&
          args[0]?.after?.code === 'ROLLBACK_ROLE'
        )
          throw new Error('Isolated audit persistence failure');
        return writeAudit(...args);
      });
    try {
      await first.agent
        .post(`${api}/roles`)
        .send({ ...rolePayload, code: 'ROLLBACK_ROLE' })
        .timeout({ deadline: 10000 })
        .expect(500);
      expect(
        await connection
          .model('Role')
          .countDocuments({ tenantId: first.tenantId, code: 'ROLLBACK_ROLE' }),
      ).toBe(0);
      expect(
        await connection.model('TenantEvent').countDocuments({
          tenantId: first.tenantId,
          'details.roleCode': 'ROLLBACK_ROLE',
        }),
      ).toBe(0);
    } finally {
      fault.mockRestore();
    }
    const unused = await first.agent
      .post(`${api}/roles`)
      .send({ ...rolePayload, code: 'UNUSED_ROLE' })
      .expect(201);
    await first.agent.delete(`${api}/roles/${unused.body.data.id}`).expect(200);
    const deletionAudit = await first.agent
      .get(`${api}/audit-logs`)
      .query({ module: 'ROLES', action: 'DELETE', search: unused.body.data.id })
      .expect(200);
    expect(deletionAudit.body.data.meta.total).toBe(1);

    // Audited business writes keep values safe and roll back when audit persistence fails.
    const workflowCustomer = await second.agent
      .post(`${api}/customers`)
      .send({ name: 'Workflow client', phone: '+12025550126' })
      .expect(201);
    const workflowCustomerId = workflowCustomer.body.data._id;
    await second.agent
      .put(`${api}/customers/${workflowCustomerId}`)
      .send({ name: 'Edited workflow client' })
      .expect(200);
    // Real enqueue + worker checks, with the email queue paused so no SMTP request is made.
    const emailQueue = app.get<Queue>(getQueueToken('emails'));
    await emailQueue.pause();
    const preferences = {
      email: 'allowed',
      sms: 'unknown',
      whatsapp: 'unknown',
      phone: 'unknown',
      marketingConsent: 'granted',
      source: 'Isolated consent reference',
    };
    const recipient = 'consenting@example.test';
    const recipientRecord = await second.agent
      .post(`${api}/customers`)
      .send({ name: 'Consenting recipient', email: recipient })
      .expect(201);
    await second.agent
      .post(`${api}/emails/templates`)
      .send({
        code: 'E2E_PROMO',
        name: 'Promotion',
        type: 'PROMOTIONAL',
        subject: 'Test',
        body: 'Test message',
      })
      .expect(201);
    await second.agent
      .post(`${api}/emails/send`)
      .send({ templateCode: 'E2E_PROMO', to: recipient })
      .expect(400);
    await second.agent
      .put(`${api}/customers/${recipientRecord.body.data._id}`)
      .send({ communicationPreferences: { ...preferences, source: '' } })
      .expect(400);
    await second.agent
      .put(`${api}/customers/${recipientRecord.body.data._id}`)
      .send({ communicationPreferences: null })
      .expect(400);
    const allowed = await second.agent
      .put(`${api}/customers/${recipientRecord.body.data._id}`)
      .send({ communicationPreferences: preferences })
      .expect(200);
    expect(allowed.body.data.communicationPreferences.updatedBy).toBe(
      second.userId,
    );
    // Another company's opt-out cannot block this company.
    await first.agent
      .post(`${api}/customers`)
      .send({
        name: 'Other company recipient',
        email: recipient,
        communicationPreferences: {
          ...preferences,
          email: 'blocked',
          marketingConsent: 'denied',
        },
      })
      .expect(201);
    const queued = await second.agent
      .post(`${api}/emails/send`)
      .send({ templateCode: 'E2E_PROMO', to: recipient })
      .expect(201);
    await second.agent
      .put(`${api}/customers/${recipientRecord.body.data._id}`)
      .send({
        communicationPreferences: {
          ...preferences,
          email: 'blocked',
          marketingConsent: 'denied',
        },
      })
      .expect(200);
    await app
      .get(EmailsService)
      .sendEmail(queued.body.data._id, second.tenantId);
    const suppressed = await connection
      .model('EmailLog')
      .findById(queued.body.data._id)
      .lean<any>();
    expect(suppressed.status).toBe('SUPPRESSED');
    await second.agent
      .post(`${api}/emails/send`)
      .send({ templateCode: 'E2E_PROMO', to: recipient })
      .expect(400);
    await second.agent
      .post(`${api}/emails/templates`)
      .send({
        code: 'E2E_SERVICE',
        name: 'Service message',
        type: 'TRANSACTIONAL',
        subject: 'Service',
        body: 'Service update',
      })
      .expect(201);
    await second.agent
      .post(`${api}/emails/send`)
      .send({ templateCode: 'E2E_SERVICE', to: recipient })
      .expect(400);
    // Duplicate contact consent is conservative; an unknown contact cannot be bypassed.
    await second.agent
      .put(`${api}/customers/${recipientRecord.body.data._id}`)
      .send({ communicationPreferences: preferences })
      .expect(200);
    const duplicateContact = await second.agent
      .post(`${api}/contacts`)
      .send({
        firstName: 'Recipient contact',
        email: recipient,
        customerId: recipientRecord.body.data._id,
      })
      .expect(201);
    await second.agent
      .post(`${api}/emails/send`)
      .send({ templateCode: 'E2E_PROMO', to: recipient })
      .expect(400);
    await second.agent
      .put(`${api}/contacts/${duplicateContact.body.data._id}`)
      .send({ communicationPreferences: preferences })
      .expect(200);
    await second.agent
      .put(`${api}/contacts/${duplicateContact.body.data._id}`)
      .send({ email: 'changed@example.test' })
      .expect(200);
    const changedContact = await connection
      .model('Contact')
      .findById(duplicateContact.body.data._id)
      .lean<any>();
    expect(changedContact.communicationPreferences.marketingConsent).toBe(
      'unknown',
    );
    await emailQueue.resume();

    const catalogUrl = `${api}/quotations/catalog/items`;
    const catalogPayload = {
      sku: 'CONSULT-01',
      name: 'Consultation',
      kind: 'service',
      unit: 'visit',
      currency: 'USD',
      price: 100,
      isActive: true,
    };
    const beforeCatalogAudit = auditService.create.bind(auditService);
    const catalogFault = jest
      .spyOn(auditService, 'create')
      .mockImplementation(async (...args) => {
        if (args[0]?.entityType === 'CatalogItem')
          throw new Error('Isolated catalog audit failure');
        return beforeCatalogAudit(...args);
      });
    try {
      await second.agent
        .post(catalogUrl)
        .send({ ...catalogPayload, sku: 'ROLLBACK-CATALOG' })
        .expect(500);
    } finally {
      catalogFault.mockRestore();
    }
    expect(
      await connection
        .model('CatalogItem')
        .countDocuments({ tenantId: second.tenantId, sku: 'ROLLBACK-CATALOG' }),
    ).toBe(0);
    const catalogItem = await second.agent
      .post(catalogUrl)
      .send(catalogPayload)
      .expect(201);
    const catalogId = catalogItem.body.data._id;
    await second.agent.post(catalogUrl).send(catalogPayload).expect(409);
    await second.agent
      .post(catalogUrl)
      .send({ ...catalogPayload, sku: 'BAD', price: -1 })
      .expect(400);
    const foreignCatalog: any = await connection
      .model('CatalogItem')
      .create({ ...catalogPayload, tenantId: first.tenantId });
    const listedCatalog = await second.agent
      .get(catalogUrl)
      .query({ search: 'CONSULT', active: 'true' })
      .expect(200);
    expect(listedCatalog.body.data.items.map((item: any) => item._id)).toEqual([
      catalogId,
    ]);
    await first.agent.get(catalogUrl).expect(403);
    await restricted.get(catalogUrl).expect(403);
    const quotePayload = {
      customerId: workflowCustomerId,
      currency: 'USD',
      items: [
        {
          catalogItemId: catalogId,
          catalogUpdatedAt: catalogItem.body.data.updatedAt,
          name: 'Forged name',
          price: 1,
          quantity: 2,
        },
      ],
    };
    await second.agent
      .post(`${api}/quotations`)
      .send({ ...quotePayload, currency: 'INR' })
      .expect(400);
    await second.agent
      .post(`${api}/quotations`)
      .send({
        ...quotePayload,
        items: [
          {
            ...quotePayload.items[0],
            catalogItemId: String(foreignCatalog._id),
          },
        ],
      })
      .expect(404);
    const catalogQuote = await second.agent
      .post(`${api}/quotations`)
      .send(quotePayload)
      .expect(201);
    expect(catalogQuote.body.data.totalAmount).toBe(200);
    expect(catalogQuote.body.data.items[0]).toMatchObject({
      name: 'Consultation',
      price: 100,
      sku: 'CONSULT-01',
      unit: 'visit',
    });
    const linkedInvoice = await second.agent
      .post(`${api}/invoices`)
      .send({
        customerId: workflowCustomerId,
        quotationId: catalogQuote.body.data._id,
        amount: 200,
        currency: 'USD',
      })
      .expect(201);
    expect(linkedInvoice.body.data.items[0].price).toBe(100);
    const competingCatalogEdits = await Promise.all(
      [0, 1].map(() =>
        second.agent.put(`${catalogUrl}/${catalogId}`).send({
          ...catalogPayload,
          price: 150,
          expectedUpdatedAt: catalogItem.body.data.updatedAt,
        }),
      ),
    );
    expect(
      competingCatalogEdits.map((response) => response.status).sort(),
    ).toEqual([200, 409]);
    const revisedItem = competingCatalogEdits.find(
      (response) => response.status === 200,
    )!;
    await second.agent
      .put(`${catalogUrl}/${catalogId}`)
      .send({
        ...catalogPayload,
        price: 200,
        expectedUpdatedAt: catalogItem.body.data.updatedAt,
      })
      .expect(409);
    await second.agent.post(`${api}/quotations`).send(quotePayload).expect(409);
    expect(
      (
        await second.agent
          .get(`${api}/quotations/${catalogQuote.body.data._id}`)
          .expect(200)
      ).body.data.items[0].price,
    ).toBe(100);
    await second.agent
      .put(`${api}/quotations/${catalogQuote.body.data._id}`)
      .send({
        items: [
          {
            ...quotePayload.items[0],
            catalogUpdatedAt: revisedItem.body.data.updatedAt,
          },
        ],
      })
      .expect(200);
    const editedInvoice = await second.agent
      .put(`${api}/invoices/${linkedInvoice.body.data._id}`)
      .send({ notes: 'Keep the issued snapshot' })
      .expect(200);
    expect(editedInvoice.body.data.amount).toBe(200);
    expect(editedInvoice.body.data.items[0].price).toBe(100);
    await second.agent
      .put(`${api}/invoices/${linkedInvoice.body.data._id}`)
      .send({ amount: 99 })
      .expect(400);
    await second.agent
      .put(`${catalogUrl}/${catalogId}`)
      .send({
        ...catalogPayload,
        price: 150,
        isActive: false,
        expectedUpdatedAt: revisedItem.body.data.updatedAt,
      })
      .expect(200);
    await second.agent
      .post(`${api}/quotations`)
      .send({
        ...quotePayload,
        items: [
          {
            ...quotePayload.items[0],
            catalogUpdatedAt: revisedItem.body.data.updatedAt,
          },
        ],
      })
      .expect(404);
    const catalogAudit = await second.agent
      .get(`${api}/audit-logs`)
      .query({ search: catalogId })
      .expect(200);
    expect(
      catalogAudit.body.data.items.some(
        (item: any) =>
          item.entityType === 'CatalogItem' && item.action === 'UPDATE',
      ),
    ).toBe(true);

    const invoice = await second.agent
      .post(`${api}/invoices`)
      .send({ customerId: workflowCustomerId, amount: 100, currency: 'USD' })
      .expect(201);
    const invoiceId = invoice.body.data._id;
    const paymentResults = await Promise.all([
      second.agent
        .put(`${api}/invoices/${invoiceId}/payment`)
        .send({ amount: 60 }),
      second.agent
        .put(`${api}/invoices/${invoiceId}/payment`)
        .send({ amount: 60 }),
    ]);
    expect(paymentResults.map((response) => response.status).sort()).toEqual([
      200, 400,
    ]);
    expect(
      (await connection.model('Invoice').findById(invoiceId).lean<any>())
        .paidAmount,
    ).toBe(60);
    const invoiceAudit = await second.agent
      .get(`${api}/audit-logs`)
      .query({ module: 'INVOICES', action: 'PAYMENT', search: invoiceId })
      .expect(200);
    expect(invoiceAudit.body.data.meta.total).toBe(1);
    expect(invoiceAudit.body.data.items[0].after.paidAmount).toBe(60);
    expect(invoiceAudit.body.data.items[0].ipAddress).toBeTruthy();
    const businessWrite = auditService.create.bind(auditService);
    const invoiceFailure = jest
      .spyOn(auditService, 'create')
      .mockImplementation(async (...args) => {
        if (args[0]?.module === 'INVOICES' && args[0]?.action === 'PAYMENT')
          throw new Error('Isolated payment audit failure');
        return businessWrite(...args);
      });
    try {
      await second.agent
        .put(`${api}/invoices/${invoiceId}/payment`)
        .send({ amount: 40 })
        .expect(500);
    } finally {
      invoiceFailure.mockRestore();
    }
    expect(
      (await connection.model('Invoice').findById(invoiceId).lean<any>())
        .paidAmount,
    ).toBe(60);
    const lead = await second.agent
      .post(`${api}/leads`)
      .send({ name: 'Workflow lead', phone: '+12025550127' })
      .expect(201);
    await second.agent
      .put(`${api}/leads/${lead.body.data._id}/assign`)
      .send({ userId: second.userId })
      .expect(200);
    const conversion = await second.agent
      .put(`${api}/leads/${lead.body.data._id}/convert`)
      .expect(200);
    expect(conversion.body.success).toBe(true);
    await second.agent.delete(`${api}/leads/${lead.body.data._id}`).expect(200);
    const deleteAudit = await second.agent
      .get(`${api}/audit-logs`)
      .query({ module: 'LEADS', action: 'DELETE', search: lead.body.data._id })
      .expect(200);
    expect(deleteAudit.body.data.meta.total).toBe(1);
    expect(JSON.stringify(deleteAudit.body.data.items)).not.toContain(
      'Workflow lead',
    );

    const duplicatePrimary = await second.agent
      .post(`${api}/leads`)
      .send({ name: 'Duplicate lead primary', email: 'same-lead@example.test' })
      .expect(201);
    const duplicateSecondary = await second.agent
      .post(`${api}/leads`)
      .send({
        name: 'Duplicate lead secondary',
        email: 'same-lead@example.test',
      })
      .expect(201);
    const leadTaskId = new mongoose.Types.ObjectId();
    await connection.model('Task').collection.insertOne({
      _id: leadTaskId,
      tenantId: new mongoose.Types.ObjectId(second.tenantId),
      leadId: new mongoose.Types.ObjectId(duplicateSecondary.body.data._id),
      title: 'isolated lead merge fixture',
      assignedTo: new mongoose.Types.ObjectId(second.userId),
      createdBy: new mongoose.Types.ObjectId(second.userId),
      status: 'OPEN',
      priority: 'MEDIUM',
      type: 'OTHER',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const leadDuplicates = await second.agent
      .get(`${api}/leads/duplicates`)
      .expect(200);
    expect(
      leadDuplicates.body.data.some(
        (group: any) =>
          group.records.some(
            (item: any) => item._id === duplicatePrimary.body.data._id,
          ) &&
          group.records.some(
            (item: any) => item._id === duplicateSecondary.body.data._id,
          ),
      ),
    ).toBe(true);
    await second.agent
      .post(`${api}/leads/merge`)
      .send({
        masterId: duplicatePrimary.body.data._id,
        duplicateIds: [duplicateSecondary.body.data._id],
      })
      .expect(201);
    const archivedLead = await connection
      .model('Lead')
      .findById(duplicateSecondary.body.data._id)
      .lean<any>();
    expect(String(archivedLead.mergedIntoLeadId)).toBe(
      duplicatePrimary.body.data._id,
    );
    const movedLeadTask = await connection
      .model('Task')
      .collection.findOne({ _id: leadTaskId });
    expect(String(movedLeadTask?.leadId)).toBe(duplicatePrimary.body.data._id);
    await second.agent
      .get(`${api}/audit-logs`)
      .query({
        module: 'LEADS',
        action: 'MERGE',
        search: duplicatePrimary.body.data._id,
      })
      .expect(200);

    const contactPrimary = await second.agent
      .post(`${api}/contacts`)
      .send({
        firstName: 'Primary duplicate contact',
        email: 'contact-primary@example.test',
        phone: '+12025550188',
        customerId: workflowCustomerId,
        communicationPreferences: {
          email: 'allowed',
          sms: 'unknown',
          whatsapp: 'unknown',
          phone: 'unknown',
          marketingConsent: 'unknown',
        },
      })
      .expect(201);
    const contactDuplicate = await second.agent
      .post(`${api}/contacts`)
      .send({
        firstName: 'Duplicate contact',
        email: 'contact-duplicate@example.test',
        phone: '+12025550188',
        customerId: workflowCustomerId,
        communicationPreferences: {
          email: 'blocked',
          sms: 'unknown',
          whatsapp: 'unknown',
          phone: 'unknown',
          marketingConsent: 'denied',
        },
      })
      .expect(201);
    const contactNoteId = new mongoose.Types.ObjectId();
    await connection.model('Note').collection.insertOne({
      _id: contactNoteId,
      tenantId: new mongoose.Types.ObjectId(second.tenantId),
      entityId: new mongoose.Types.ObjectId(contactDuplicate.body.data._id),
      entityType: 'CONTACT',
      content: 'isolated merge fixture',
      createdBy: new mongoose.Types.ObjectId(second.userId),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const contactGroups = await second.agent
      .get(`${api}/contacts/duplicates`)
      .expect(200);
    expect(
      contactGroups.body.data.some(
        (group: any) =>
          group.records.some(
            (item: any) => item._id === contactPrimary.body.data._id,
          ) &&
          group.records.some(
            (item: any) => item._id === contactDuplicate.body.data._id,
          ),
      ),
    ).toBe(true);
    await second.agent
      .post(`${api}/contacts/merge`)
      .send({
        masterId: contactPrimary.body.data._id,
        duplicateIds: [contactDuplicate.body.data._id],
      })
      .expect(201);
    const mergedContact = await connection
      .model('Contact')
      .findById(contactPrimary.body.data._id)
      .lean<any>();
    expect(mergedContact.communicationPreferences.email).toBe('blocked');
    expect(mergedContact.communicationPreferences.marketingConsent).toBe(
      'denied',
    );
    const archivedContact = await connection
      .model('Contact')
      .findById(contactDuplicate.body.data._id)
      .lean<any>();
    expect(String(archivedContact.mergedIntoContactId)).toBe(
      contactPrimary.body.data._id,
    );
    const movedContactNote = await connection
      .model('Note')
      .collection.findOne({ _id: contactNoteId });
    expect(String(movedContactNote?.entityId)).toBe(
      contactPrimary.body.data._id,
    );

    const convertedDuplicate = await second.agent
      .post(`${api}/leads`)
      .send({
        name: 'Converted lead duplicate',
        email: 'converted-merge@example.test',
      })
      .expect(201);
    await second.agent
      .put(`${api}/leads/${convertedDuplicate.body.data._id}/convert`)
      .expect(200);
    const unconvertedDuplicate = await second.agent
      .post(`${api}/leads`)
      .send({
        name: 'Unconverted lead duplicate',
        email: 'converted-merge@example.test',
      })
      .expect(201);
    await second.agent
      .post(`${api}/leads/merge`)
      .send({
        masterId: convertedDuplicate.body.data._id,
        duplicateIds: [unconvertedDuplicate.body.data._id],
      })
      .expect(409);

    const switchConfig = await second.agent
      .get(`${api}/settings/customization`)
      .expect(200);

    await connection
      .model('TenantSubscription')
      .updateOne(
        { tenantId: second.tenantId, isCurrent: true },
        { $set: { planChangePending: true } },
      );
    await second.agent
      .put(`${api}/settings/customization`)
      .send({
        revision: switchConfig.body.data.revision,
        businessType: 'clinic',
      })
      .expect(409);
    await connection
      .model('TenantSubscription')
      .updateOne(
        { tenantId: second.tenantId, isCurrent: true },
        { $set: { planChangePending: false } },
      );
    const switched = await second.agent
      .put(`${api}/settings/customization`)
      .send({
        revision: switchConfig.body.data.revision,
        businessType: 'clinic',
      })
      .expect(200);
    expect(switched.body.data.businessType).toBe('clinic');
    expect(switched.body.data.labels).toEqual(switchConfig.body.data.labels);
    await second.agent
      .get(`${api}/customers/${workflowCustomerId}`)
      .expect(200);
    await second.agent
      .put(`${api}/settings/customization`)
      .send({
        revision: switched.body.data.revision,
        businessType: 'real_estate',
      })
      .expect(409);
    await second.agent
      .put(`${api}/settings/customization`)
      .send({ revision: switched.body.data.revision, businessType: 'general' })
      .expect(200);

    const beforeRace = await second.agent
      .get(`${api}/settings/customization`)
      .expect(200);
    const raceSubscription = await connection
      .model('TenantSubscription')
      .findOne({ tenantId: second.tenantId, isCurrent: true })
      .lean<any>();
    const billingIndustryRace = await Promise.all([
      second.agent
        .post(
          `${billing(second.tenantId)}/subscriptions/${raceSubscription._id}/plan`,
        )
        .send({ planId: generalPlan, effective: 'period_end' }),
      second.agent.put(`${api}/settings/customization`).send({
        revision: beforeRace.body.data.revision,
        businessType: 'clinic',
      }),
    ]);
    expect(
      billingIndustryRace.filter((response) => response.status < 300),
    ).toHaveLength(1);
    expect(
      billingIndustryRace
        .filter((response) => response.status >= 300)
        .every((response) => [400, 403, 409].includes(response.status)),
    ).toBe(true);
    const afterRace = await connection
      .model('TenantSubscription')
      .findById(raceSubscription._id)
      .lean<any>();
    expect(afterRace.planChangePending).toBe(false);
    const finalIndustry = await second.agent
      .get(`${api}/settings/customization`)
      .expect(200);
    if (afterRace.scheduledPlan)
      expect(afterRace.scheduledPlan.eligibleBusinessTypes).toContain(
        finalIndustry.body.data.businessType,
      );

    const task = await first.agent
      .post(`${api}/tasks`)
      .send({
        title: 'Isolated overdue reminder',
        reminderAt: new Date(Date.now() - 60_000).toISOString(),
      })
      .expect(201);
    const taskId = task.body.data._id;
    expect(taskId).toBeTruthy();
    const taskCreateAudit = await first.agent
      .get(`${api}/audit-logs`)
      .query({ module: 'TASKS', action: 'CREATE', search: taskId })
      .expect(200);
    expect(taskCreateAudit.body.data.meta.total).toBe(1);
    expect(JSON.stringify(taskCreateAudit.body.data.items)).not.toContain(
      'Isolated overdue reminder',
    );
    const auditCreate = auditService.create.bind(auditService);
    const taskAuditFailure = jest
      .spyOn(auditService, 'create')
      .mockImplementation(async (...args) => {
        if (args[0]?.module === 'TASKS' && args[0]?.action === 'UPDATE')
          throw new Error('Isolated task audit failure');
        return auditCreate(...args);
      });
    try {
      await first.agent
        .put(`${api}/tasks/${taskId}`)
        .send({ title: 'Audit failure must roll this back' })
        .expect(500);
    } finally {
      taskAuditFailure.mockRestore();
    }
    expect(
      (await connection.model<Task>('Task').findById(taskId).lean())?.title,
    ).toBe('Isolated overdue reminder');
    const lifecycleTask = await first.agent
      .post(`${api}/tasks`)
      .send({ title: 'Complete and remove task' })
      .expect(201);
    await first.agent
      .put(`${api}/tasks/${lifecycleTask.body.data._id}/status`)
      .send({ status: 'DONE' })
      .expect(200);
    const taskStatusAudit = await first.agent
      .get(`${api}/audit-logs`)
      .query({
        module: 'TASKS',
        action: 'UPDATE',
        search: lifecycleTask.body.data._id,
      })
      .expect(200);
    expect(taskStatusAudit.body.data.meta.total).toBe(1);
    await first.agent
      .delete(`${api}/tasks/${lifecycleTask.body.data._id}`)
      .expect(200);
    const taskDeleteAudit = await first.agent
      .get(`${api}/audit-logs`)
      .query({
        module: 'TASKS',
        action: 'DELETE',
        search: lifecycleTask.body.data._id,
      })
      .expect(200);
    expect(taskDeleteAudit.body.data.meta.total).toBe(1);
    const hidden = await first.agent
      .put(`${api}/settings/customization`)
      .send({ revision: edited.body.data.revision, hiddenModules: ['TASKS'] })
      .expect(200);
    const reminders = app.get(TaskRemindersProcessor);
    await reminders.process({} as Job);
    expect(
      (await connection.model<Task>('Task').findById(taskId).lean())
        ?.reminderSentAt,
    ).toBeFalsy();
    const notificationFilter = {
      tenantId: first.tenantId,
      title: 'Task reminder',
      redirectUrl: `/tasks/${taskId}`,
    };
    expect(
      await connection.model('Notification').countDocuments(notificationFilter),
    ).toBe(0);
    await first.agent
      .put(`${api}/settings/customization`)
      .send({ revision: hidden.body.data.revision, hiddenModules: [] })
      .expect(200);
    await Promise.all([
      reminders.process({} as Job),
      reminders.process({} as Job),
    ]);
    expect(
      (await connection.model<Task>('Task').findById(taskId).lean())
        ?.reminderSentAt,
    ).toBeTruthy();
    expect(
      await connection.model('Notification').countDocuments(notificationFilter),
    ).toBe(1);

    const estate = await signup('e2e-estate', 'real_estate');
    const foreignEstate = await signup('e2e-other-estate', 'real_estate');
    for (const company of [estate, foreignEstate])
      await company.agent
        .post(`${billing(company.tenantId)}/subscriptions`)
        .send({ planId: estatePlan, billingContact: contact })
        .expect(201);
    const estateClient = await estate.agent
      .post(`${api}/customers`)
      .send({ name: 'Estate client', phone: '+12025550124' })
      .expect(201);
    const propertyPayload = {
      title: 'Original property',
      listingType: 'SALE',
      price: 500000,
      currency: 'USD',
      propertyType: 'House',
      address: 'Isolated test address',
      city: 'Test city',
      bedrooms: 3,
    };
    const createdProperty = await estate.agent
      .post(`${api}/industry/real-estate/properties`)
      .send(propertyPayload)
      .expect(201);
    const propertyId = createdProperty.body.data._id;
    const propertyEdit = {
      ...propertyPayload,
      title: 'Updated property',
      expectedUpdatedAt: createdProperty.body.data.updatedAt,
    };
    await estate.agent
      .put(`${api}/industry/real-estate/properties/${propertyId}`)
      .send(propertyEdit)
      .expect(200);
    await estate.agent
      .put(`${api}/industry/real-estate/properties/${propertyId}`)
      .send(propertyEdit)
      .expect(409);
    await foreignEstate.agent
      .put(`${api}/industry/real-estate/properties/${propertyId}`)
      .send(propertyEdit)
      .expect(404);
    const requirementPayload = {
      customerId: estateClient.body.data._id,
      listingType: 'SALE',
      city: 'Test city',
      minPrice: 400000,
      maxPrice: 600000,
      currency: 'USD',
    };
    const requirement = await estate.agent
      .post(`${api}/industry/real-estate/buyer-requirements`)
      .send(requirementPayload)
      .expect(201);
    await estate.agent
      .put(
        `${api}/industry/real-estate/buyer-requirements/${requirement.body.data._id}`,
      )
      .send({
        ...requirementPayload,
        maxPrice: 550000,
        expectedUpdatedAt: requirement.body.data.updatedAt,
      })
      .expect(200);
    await estate.agent
      .put(
        `${api}/industry/real-estate/buyer-requirements/${requirement.body.data._id}`,
      )
      .send({
        ...requirementPayload,
        maxPrice: 1,
        expectedUpdatedAt: requirement.body.data.updatedAt,
      })
      .expect(400);
    const matches = await estate.agent
      .get(
        `${api}/industry/real-estate/buyer-requirements/${requirement.body.data._id}/matches`,
      )
      .expect(200);
    expect(
      matches.body.data.map((item: { _id: string }) => item._id),
    ).toContain(propertyId);
    const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
    const slot = (offset: number) => ({
      startsAt: new Date(tomorrow + offset * 60 * 60 * 1000).toISOString(),
      endsAt: new Date(tomorrow + (offset + 1) * 60 * 60 * 1000).toISOString(),
    });
    const visitPayload = { propertyId, customerId: estateClient.body.data._id };
    const visit = await estate.agent
      .post(`${api}/industry/real-estate/site-visits`)
      .send({ ...visitPayload, ...slot(0) })
      .expect(201);
    await estate.agent
      .post(`${api}/industry/real-estate/site-visits`)
      .send({ ...visitPayload, ...slot(2) })
      .expect(201);
    const visitUrl = `${api}/industry/real-estate/site-visits/${visit.body.data._id}`;
    await estate.agent
      .patch(`${visitUrl}/reschedule`)
      .send({ ...slot(2), expectedUpdatedAt: visit.body.data.updatedAt })
      .expect(409);
    const moved = await estate.agent
      .patch(`${visitUrl}/reschedule`)
      .send({ ...slot(4), expectedUpdatedAt: visit.body.data.updatedAt })
      .expect(200);
    expect(moved.body.data.startsAt).toBe(slot(4).startsAt);
    await estate.agent
      .patch(`${visitUrl}/reschedule`)
      .send({ ...slot(6), expectedUpdatedAt: visit.body.data.updatedAt })
      .expect(409);
    await foreignEstate.agent
      .patch(`${visitUrl}/reschedule`)
      .send({ ...slot(6), expectedUpdatedAt: moved.body.data.updatedAt })
      .expect(404);
    const closedVisit = await estate.agent
      .patch(`${visitUrl}/status`)
      .send({ status: 'CANCELLED' })
      .expect(200);
    await estate.agent
      .patch(`${visitUrl}/reschedule`)
      .send({ ...slot(6), expectedUpdatedAt: closedVisit.body.data.updatedAt })
      .expect(409);

    const clinic = await signup('e2e-clinic', 'clinic');
    await clinic.agent
      .post(`${billing(clinic.tenantId)}/subscriptions`)
      .send({ planId: clinicPlan, billingContact: contact })
      .expect(201);
    const patient = await clinic.agent
      .post(`${api}/customers`)
      .send({ name: 'Administrative test patient', phone: '+12025550125' })
      .expect(201);
    const visitDay = new Date(Date.now() + 48 * 60 * 60 * 1000);
    visitDay.setUTCHours(10, 0, 0, 0);
    await clinic.agent
      .put(`${api}/industry/clinic/availability`)
      .send({
        practitionerId: clinic.userId,
        dayOfWeek: visitDay.getUTCDay(),
        startTime: '09:00',
        endTime: '17:00',
        timeZone: 'UTC',
      })
      .expect(200);
    const clinicStart = visitDay.toISOString();
    const clinicEnd = new Date(
      visitDay.getTime() + 60 * 60 * 1000,
    ).toISOString();
    const followUpAt = new Date(
      visitDay.getTime() + 24 * 60 * 60 * 1000,
    ).toISOString();
    const appointmentPayload = {
      patientId: patient.body.data._id,
      practitionerId: clinic.userId,
      startsAt: clinicStart,
      endsAt: clinicEnd,
      timeZone: 'UTC',
      followUpAt,
    };
    const appointment = await clinic.agent
      .post(`${api}/industry/clinic/appointments`)
      .send(appointmentPayload)
      .expect(201);
    const appointmentUrl = `${api}/industry/clinic/appointments/${appointment.body.data._id}`;
    expect(appointment.body.data.followUpTaskId).toBeTruthy();
    const tasksBeforeConflict = await connection
      .model<Task>('Task')
      .countDocuments({ tenantId: clinic.tenantId });
    await clinic.agent
      .post(`${api}/industry/clinic/appointments`)
      .send(appointmentPayload)
      .expect(409);
    expect(
      await connection
        .model<Task>('Task')
        .countDocuments({ tenantId: clinic.tenantId }),
    ).toBe(tasksBeforeConflict);
    await clinic.agent.get(`${appointmentUrl}/follow-up-repair`).expect(409);
    // Deliberately remove only a disposable fixture task to simulate a historical broken link.
    await connection.model<Task>('Task').deleteOne({
      _id: appointment.body.data.followUpTaskId,
      tenantId: clinic.tenantId,
    });
    const preview = await clinic.agent
      .get(`${appointmentUrl}/follow-up-repair`)
      .expect(200);
    expect(
      await connection
        .model<Task>('Task')
        .countDocuments({ tenantId: clinic.tenantId }),
    ).toBe(tasksBeforeConflict - 1);
    await clinic.agent
      .post(`${appointmentUrl}/follow-up-repair`)
      .send({
        expectedUpdatedAt: preview.body.data.expectedUpdatedAt,
        confirm: false,
      })
      .expect(400);
    const repaired = await clinic.agent
      .post(`${appointmentUrl}/follow-up-repair`)
      .send({
        expectedUpdatedAt: preview.body.data.expectedUpdatedAt,
        confirm: true,
      })
      .expect(201);
    expect(repaired.body.data.followUpTaskId).not.toBe(
      appointment.body.data.followUpTaskId,
    );
    await clinic.agent
      .post(`${appointmentUrl}/follow-up-repair`)
      .send({
        expectedUpdatedAt: preview.body.data.expectedUpdatedAt,
        confirm: true,
      })
      .expect(409);
    expect(
      await connection
        .model<Task>('Task')
        .countDocuments({ tenantId: clinic.tenantId }),
    ).toBe(tasksBeforeConflict);
    const movedAppointment = await clinic.agent
      .patch(`${appointmentUrl}/reschedule`)
      .send({
        startsAt: new Date(
          visitDay.getTime() + 2 * 60 * 60 * 1000,
        ).toISOString(),
        endsAt: new Date(visitDay.getTime() + 3 * 60 * 60 * 1000).toISOString(),
        timeZone: 'UTC',
      })
      .expect(200);
    expect(new Date(movedAppointment.body.data.followUpAt).getTime()).toBe(
      new Date(followUpAt).getTime() + 2 * 60 * 60 * 1000,
    );
    const movedTask = await connection
      .model<Task>('Task')
      .findById(repaired.body.data.followUpTaskId)
      .lean();
    expect(movedTask?.reminderAt?.toISOString()).toBe(
      movedAppointment.body.data.followUpAt,
    );
    await clinic.agent
      .patch(`${appointmentUrl}/status`)
      .send({ status: 'CANCELLED' })
      .expect(200);
    expect(
      (
        await connection
          .model<Task>('Task')
          .findById(repaired.body.data.followUpTaskId)
          .lean()
      )?.status,
    ).toBe('CANCELLED');

    // An expired subscription pauses reminders without claiming them.
    const expiredTask = await first.agent
      .post(`${api}/tasks`)
      .send({
        title: 'Paused expired reminder',
        reminderAt: new Date(Date.now() - 60_000).toISOString(),
      })
      .expect(201);
    await connection
      .model('TenantSubscription')
      .updateOne(
        { tenantId: first.tenantId, isCurrent: true },
        { $set: { status: 'expired' } },
      );
    await reminders.process({} as Job);
    expect(
      (
        await connection
          .model<Task>('Task')
          .findById(expiredTask.body.data._id)
          .lean()
      )?.reminderSentAt,
    ).toBeFalsy();
    const oldCookies = (
      await first.agent.post(`${api}/auth/refresh`).expect(201)
    ).headers['set-cookie'];
    await first.agent.post(`${api}/auth/logout`).expect(201);
    await request(app.getHttpServer())
      .get(`${api}/auth/me`)
      .set('Cookie', oldCookies)
      .expect(401);
    let throttled = false;
    for (let attempt = 0; attempt < 11; attempt++) {
      const response = await request(app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: 'missing@example.test', password });
      if (response.status === 429) {
        throttled = true;
        break;
      }
      expect(response.status).toBe(401);
    }
    expect(throttled).toBe(true);
  });
});
