import { createHmac } from 'crypto';
import { RazorpayPaymentProvider } from './razorpay-payment-provider';

describe('Razorpay webhook verification', () => {
  const provider = new RazorpayPaymentProvider();
  const originalSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  beforeAll(() => {
    process.env.RAZORPAY_WEBHOOK_SECRET = 'isolated-test-webhook-secret';
  });
  afterAll(() => {
    if (originalSecret === undefined)
      delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = originalSecret;
  });
  function signed(payload: any) {
    const raw = Buffer.from(JSON.stringify(payload));
    return {
      raw,
      signature: createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
        .update(raw)
        .digest('hex'),
    };
  }
  it('rejects tampered bytes and missing event IDs', async () => {
    const payload = { event: 'subscription.charged' };
    const { raw, signature } = signed(payload);
    await expect(
      provider.verifyWebhook(payload, signature, Buffer.from('{}'), 'evt1'),
    ).rejects.toThrow();
    await expect(
      provider.verifyWebhook(payload, signature, raw),
    ).rejects.toThrow();
  });
  it('preserves provider references and renewal dates', async () => {
    const payload = {
      event: 'subscription.charged',
      created_at: 100,
      payload: {
        subscription: {
          entity: {
            id: 'sub_test',
            current_start: 90,
            current_end: 200,
            notes: { subscription_id: 'local', invoice_id: 'old_invoice' },
          },
        },
        payment: {
          entity: {
            id: 'pay_test',
            invoice_id: 'inv_test',
            amount: 900,
            currency: 'INR',
          },
        },
      },
    };
    const { raw, signature } = signed(payload);
    await expect(
      provider.verifyWebhook(payload, signature, raw, 'evt1'),
    ).resolves.toMatchObject({
      type: 'checkout.completed',
      subscriptionId: 'local',
      invoiceId: undefined,
      providerInvoiceId: 'inv_test',
      amountMinorUnits: 900,
      periodStartsAt: 90,
      periodEndsAt: 200,
    });
  });
  it.each(['subscription.pending', 'subscription.halted', 'payment.failed'])(
    'maps %s to failure processing',
    async (event) => {
      const payload = { event };
      const { raw, signature } = signed(payload);
      await expect(
        provider.verifyWebhook(payload, signature, raw, 'evt1'),
      ).resolves.toMatchObject({ type: 'invoice.payment_failed' });
    },
  );
  it('acknowledges valid unsupported events without retrying forever', async () => {
    const payload = { event: 'payment.authorized' };
    const { raw, signature } = signed(payload);
    await expect(
      provider.verifyWebhook(payload, signature, raw, 'evt1'),
    ).resolves.toMatchObject({ type: 'ignored' });
  });
});
