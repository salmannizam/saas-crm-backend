import { createHmac } from 'crypto';
import { CashfreePaymentProvider } from './cashfree-payment-provider';
import { CheckoutRequest } from './payment-provider';

describe('Cashfree adapter', () => {
  const provider = new CashfreePaymentProvider();
  const env = { ...process.env };
  const input: CheckoutRequest = {
    subscriptionId: '65a000000000000000000001',
    tenantId: '65a000000000000000000002',
    paymentAttemptId: '65a000000000000000000003',
    invoiceId: '65a000000000000000000004',
    productCode: 'CRM',
    amountMinorUnits: 12345,
    currency: 'INR',
    billingInterval: 'monthly',
    successUrl: '',
    cancelUrl: '',
    billingContact: {
      name: 'Billing',
      email: 'test@example.com',
      phone: '9999999999',
    },
  };
  beforeEach(() => {
    Object.assign(process.env, {
      CASHFREE_CLIENT_ID: 'test',
      CASHFREE_CLIENT_SECRET: 'test',
      CASHFREE_WEBHOOK_SECRET: 'test-webhook',
      CASHFREE_ENV: 'sandbox',
      PUBLIC_API_URL: 'https://api.example.com/api/v1',
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...env };
  });
  function sign(data: any) {
    const raw = Buffer.from(JSON.stringify(data));
    const timestamp = '1791000000000';
    const signature = createHmac('sha256', process.env.CASHFREE_WEBHOOK_SECRET!)
      .update(timestamp)
      .update(raw)
      .digest('base64');
    return { raw, timestamp, signature };
  }
  async function parse(payload: any) {
    const { raw, timestamp, signature } = sign(payload);
    return provider.verifyWebhook(
      payload,
      signature,
      raw,
      undefined,
      timestamp,
    );
  }
  it('rejects tampered bytes and missing timestamps', async () => {
    const payload = { type: 'SUBSCRIPTION_PAYMENT_SUCCESS' };
    const signed = sign(payload);
    await expect(
      provider.verifyWebhook(
        payload,
        signed.signature,
        Buffer.from('{}'),
        undefined,
        signed.timestamp,
      ),
    ).rejects.toThrow('Invalid Cashfree');
    await expect(
      provider.verifyWebhook(payload, signed.signature, signed.raw),
    ).rejects.toThrow('Missing Cashfree');
  });
  it('never grants paid access for a mandate authorization charge', async () => {
    await expect(
      parse({
        type: 'SUBSCRIPTION_PAYMENT_SUCCESS',
        data: {
          payment_type: 'AUTH',
          payment_status: 'SUCCESS',
          payment_amount: 1,
          payment_currency: 'INR',
        },
      }),
    ).resolves.toMatchObject({ type: 'ignored' });
  });
  it('normalizes charge amounts, references and periods without payment credentials', async () => {
    const result = await parse({
      type: 'SUBSCRIPTION_PAYMENT_SUCCESS',
      event_time: '2026-10-06T10:00:00Z',
      data: {
        subscription_id: 'sub1',
        payment_type: 'CHARGE',
        payment_status: 'SUCCESS',
        payment_amount: 123.45,
        payment_currency: 'INR',
        payment_id: 'pay1',
        cf_payment_id: 'cf1',
        cf_order_id: 'order1',
        payment_schedule_date: '2026-10-06T00:00:00Z',
        card_number: 'never-persist',
      },
    });
    expect(result).toMatchObject({
      type: 'invoice.paid',
      amountMinorUnits: 12345,
      providerReference: 'cf1',
      providerPaymentId: 'pay1',
      providerSubscriptionId: 'sub1',
      providerInvoiceId: 'order1',
      periodStartsAt: Date.parse('2026-10-06T00:00:00Z') / 1000,
    });
    expect(JSON.stringify(result)).not.toContain('never-persist');
  });
  it('rejects a successful charge without a billing date', async () => {
    await expect(
      parse({
        type: 'SUBSCRIPTION_PAYMENT_SUCCESS',
        data: { payment_type: 'CHARGE', payment_status: 'SUCCESS' },
      }),
    ).rejects.toThrow('billing schedule');
  });
  it('uses stable event IDs across redeliveries', async () => {
    const payload = { type: 'UNKNOWN', data: {} };
    expect((await parse(payload)).eventId).toBe((await parse(payload)).eventId);
  });
  it('uses merchant order ID when webhook tags are missing', async () => {
    await expect(
      parse({
        type: 'PAYMENT_SUCCESS_WEBHOOK',
        data: {
          order: { order_id: `crm_${input.paymentAttemptId}` },
          payment: {
            payment_status: 'SUCCESS',
            cf_payment_id: '42',
            payment_amount: 123.45,
            payment_currency: 'INR',
          },
        },
      }),
    ).resolves.toMatchObject({
      type: 'checkout.completed',
      paymentAttemptId: input.paymentAttemptId,
    });
  });
  it('creates hosted recurring checkout with stable idempotency and major-unit pricing', async () => {
    const fetcher = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        subscription_id: `crm_${input.paymentAttemptId}`,
        subscription_session_id: 'session',
      }),
    } as Response);
    await expect(provider.createCheckout(input)).resolves.toMatchObject({
      cashfreeSessionId: 'session',
      checkoutType: 'subscription',
      environment: 'sandbox',
    });
    const [url, options] = fetcher.mock.calls[0];
    const body = JSON.parse(options!.body as string);
    expect(url).toBe('https://sandbox.cashfree.com/pg/subscriptions');
    expect(body.plan_details.plan_amount).toBe(123.45);
    expect(body.customer_details).not.toHaveProperty(
      'customer_bank_account_number',
    );
    expect((options!.headers as any)['x-idempotency-key']).toMatch(
      /^[a-f0-9-]{36}$/,
    );
    expect(body.authorization_details.authorization_amount_refund).toBe(true);
  });
  it('classifies timeouts as uncertain infrastructure failures', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout'));
    await expect(provider.createCheckout(input)).rejects.toMatchObject({
      infrastructureFailure: true,
      outcomeUnknown: true,
    });
  });
  it('does not classify a validation rejection as an infrastructure failure', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ ok: false, status: 400 } as Response);
    await expect(provider.createCheckout(input)).rejects.toMatchObject({
      infrastructureFailure: false,
      outcomeUnknown: false,
    });
  });
  it('requires valid contact data and INR before calling the provider', () => {
    expect(() =>
      provider.validateCheckout({ ...input, currency: 'USD' }),
    ).toThrow('INR');
    expect(() =>
      provider.validateCheckout({
        ...input,
        billingContact: { name: 'X', email: 'x@example.com' },
      }),
    ).toThrow('phone');
  });
  it('rejects unsupported scheduled changes and mandate reactivation', async () => {
    await expect(
      provider.scheduleSubscriptionPlan('sub', 'plan', new Date()),
    ).rejects.toThrow('not supported');
    await expect(provider.reactivateSubscription('sub')).rejects.toThrow(
      'not supported',
    );
  });
});
