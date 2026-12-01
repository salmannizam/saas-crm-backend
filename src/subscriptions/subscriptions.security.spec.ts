import { HttpException } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';

describe('SubscriptionsService tenant entitlement security', () => {
  const tenantId = '65a000000000000000000001';

  it('enforces the active tenant plan limit and returns structured limit details', async () => {
    let queriedFilter: any;
    const service = Object.create(SubscriptionsService.prototype) as any;
    service.subscriptionModel = {
      findOne: (filter: any) => {
        queriedFilter = filter;
        return {
          sort: () => ({
            lean: () => ({
              exec: async () => ({
                status: 'active',
                productCode: 'CRM',
                currentPlan: {
                  entitlements: [
                    { key: 'crm.core', type: 'feature', value: true },
                    { key: 'seats', type: 'limit', value: 2 },
                  ],
                },
              }),
            }),
          }),
        };
      },
    };

    try {
      await service.assertTenantUsageLimit(tenantId, 'crm', 'seats', 3, 1);
      throw new Error('expected the seat limit to be enforced');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'ENTITLEMENT_LIMIT_EXCEEDED',
        entitlement: 'seats',
        limit: 2,
        usage: 2,
        requested: 1,
        attemptedUsage: 3,
        productCode: 'CRM',
      });
    }
    expect(queriedFilter).toMatchObject({
      tenantId,
      productCode: 'CRM',
      isCurrent: true,
    });
  });

  it('does not treat another tenant subscription as this tenant entitlement', async () => {
    const original = process.env.BILLING_REQUIRE_SUBSCRIPTION;
    delete process.env.BILLING_REQUIRE_SUBSCRIPTION;
    const queriedTenantIds: string[] = [];
    const service = Object.create(SubscriptionsService.prototype) as any;
    service.subscriptionModel = {
      findOne: (filter: any) => ({
        sort: () => ({
          lean: () => ({
            exec: async () => {
              queriedTenantIds.push(String(filter.tenantId));
              return null;
            },
          }),
        }),
      }),
      exists: async (filter: any) => {
        queriedTenantIds.push(String(filter.tenantId));
        return null;
      },
    };
    try {
      await expect(
        service.assertTenantUsageLimit(tenantId, 'CRM', 'seats', 999),
      ).resolves.toMatchObject({ allowed: true, unlimited: true });
      expect(queriedTenantIds.length).toBeGreaterThan(0);
      expect(queriedTenantIds.every((id) => id === tenantId)).toBe(true);
    } finally {
      if (original === undefined)
        delete process.env.BILLING_REQUIRE_SUBSCRIPTION;
      else process.env.BILLING_REQUIRE_SUBSCRIPTION = original;
    }
  });
  it('rejects expired trials and grace periods immediately', () => {
    const service = Object.create(SubscriptionsService.prototype) as any;
    expect(() =>
      service.assertCurrentAccess({
        status: 'trial',
        trialEndsAt: new Date(0),
      }),
    ).toThrow('The free trial has ended');
    expect(() =>
      service.assertCurrentAccess({
        status: 'grace_period',
        gracePeriodEndsAt: new Date(0),
      }),
    ).toThrow('grace period has ended');
    expect(() =>
      service.assertCurrentAccess({
        status: 'trial',
        trialEndsAt: new Date(Date.now() + 60000),
      }),
    ).not.toThrow();
  });
  it('requires confirmation of paid recurring renewals', () => {
    const service = Object.create(SubscriptionsService.prototype) as any;
    expect(() =>
      service.assertCurrentAccess({
        status: 'active',
        currentPlan: { priceMinorUnits: 100, billingInterval: 'monthly' },
        currentPeriodEndsAt: new Date(0),
      }),
    ).toThrow('renewal has not been confirmed');
  });
});

describe('Billing checkout and webhook safety', () => {
  const tenantId = '65a000000000000000000001';
  const subId = '65a000000000000000000002';
  const invId = '65a000000000000000000003';
  const service = () => Object.create(SubscriptionsService.prototype) as any;
  const query = (value: any) => ({
    exec: async () => value,
    select: () => ({ exec: async () => value }),
  });
  it('returns a cached checkout instead of creating another mandate', async () => {
    const s = service();
    s.paymentProvider = { select: jest.fn() };
    s.attemptModel = {
      findOne: () =>
        query({
          status: 'pending',
          checkoutData: { checkoutUrl: 'https://rzp.io/existing' },
        }),
    };
    const result = await s.beginCheckout(
      { _id: subId, tenantId },
      { _id: invId },
      100,
    );
    expect(result.data.checkoutUrl).toBe('https://rzp.io/existing');
    expect(s.paymentProvider.select).not.toHaveBeenCalled();
  });
  it('blocks an uncertain checkout from being sent to a fallback', async () => {
    const s = service();
    s.paymentProvider = { select: jest.fn() };
    s.attemptModel = {
      findOne: () =>
        query({
          status: 'pending',
          failureCode: 'PAYMENT_RECONCILIATION_REQUIRED',
        }),
    };
    await expect(
      s.beginCheckout({ _id: subId, tenantId }, { _id: invId }, 100),
    ).rejects.toThrow('reconciliation');
    expect(s.paymentProvider.select).not.toHaveBeenCalled();
  });
  it('does not create a one-time charge on top of an existing recurring mandate', async () => {
    const s = service();
    s.paymentProvider = { select: jest.fn() };
    s.attemptModel = { findOne: () => query(null) };
    await expect(
      s.beginCheckout(
        { _id: subId, tenantId, providerSubscriptionId: 'sub_existing' },
        { _id: invId },
        100,
      ),
    ).rejects.toThrow('existing mandate');
    expect(s.paymentProvider.select).not.toHaveBeenCalled();
  });
  it('deduplicates a settled payment even when its webhook event ID changes', async () => {
    const s = service();
    s.attemptModel = {
      exists: jest.fn().mockResolvedValue({ _id: 'settled' }),
    };
    s.subscriptionModel = { findOne: jest.fn() };
    await s.applyBillingEvent({
      type: 'invoice.paid',
      providerCode: 'cashfree',
      providerReference: 'payment-123',
    });
    expect(s.subscriptionModel.findOne).not.toHaveBeenCalled();
    expect(s.attemptModel.exists).toHaveBeenCalledWith(
      expect.objectContaining({
        providerCode: 'cashfree',
        providerReference: 'payment-123',
      }),
    );
  });
  it('prevents company owners from issuing themselves refunds', async () => {
    const s = service();
    s.platformStaff = { exists: jest.fn().mockResolvedValue(null) };
    s.attemptModel = { findOne: jest.fn() };
    await expect(
      s.requestRefund(tenantId, subId, invId, {
        amountMinorUnits: 100,
        idempotencyKey: 'refund-test',
      }),
    ).rejects.toThrow('platform billing staff');
    expect(s.attemptModel.findOne).not.toHaveBeenCalled();
  });
  it('clamps recurring periods at month and leap-year boundaries', () => {
    const s = service();
    expect(
      s.nextPeriod(new Date('2026-01-31T10:00:00Z'), 'monthly').toISOString(),
    ).toBe('2026-02-28T10:00:00.000Z');
    expect(
      s.nextPeriod(new Date('2024-02-29T10:00:00Z'), 'yearly').toISOString(),
    ).toBe('2025-02-28T10:00:00.000Z');
  });
});
