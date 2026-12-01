import { PaymentGatewaysService } from './payment-gateways.service';
import { ProviderRequestError } from './payment-provider';
const query = (value: any) => ({
  lean: () => ({ exec: async () => value }),
  exec: async () => value,
});
describe('Payment gateway routing', () => {
  function setup(blocked = false) {
    const razorpay: any = {
      code: 'razorpay',
      configured: true,
      validateCheckout: jest.fn(),
      createCheckout: jest.fn(),
    };
    const cashfree: any = {
      code: 'cashfree',
      configured: true,
      validateCheckout: jest.fn(),
      createCheckout: jest.fn(),
    };
    const settings: any = {
      findOne: () =>
        query({
          primary: 'razorpay',
          fallback: 'cashfree',
          failureThreshold: 3,
          cooldownSeconds: 300,
        }),
    };
    const health: any = {
      findOne: ({ code }) =>
        query(
          blocked && code === 'razorpay'
            ? { blockedUntil: new Date(Date.now() + 60000) }
            : null,
        ),
      updateOne: jest.fn(() => query(null)),
      findOneAndUpdate: jest.fn(() => query({ failures: 3 })),
    };
    const service = new PaymentGatewaysService(
      razorpay,
      cashfree,
      settings,
      health,
    );
    return { service, razorpay, cashfree, health };
  }
  it('uses primary while healthy and fallback during cooldown', async () => {
    const primary = setup();
    expect(await primary.service.select({} as any)).toBe(primary.razorpay);
    const fallback = setup(true);
    expect(await fallback.service.select({} as any)).toBe(fallback.cashfree);
  });
  it('keeps reference-based operations pinned after routing changes', () => {
    const { service, razorpay, cashfree } = setup(true);
    expect(service.provider('razorpay')).toBe(razorpay);
    expect(service.provider('cashfree')).toBe(cashfree);
    expect(() => service.provider('unknown')).toThrow();
  });
  it('opens the circuit on repeated infrastructure failure but never replays that checkout', async () => {
    const { service, razorpay, cashfree, health } = setup();
    razorpay.createCheckout.mockRejectedValue(
      new ProviderRequestError(true, true),
    );
    await expect(service.createCheckout(razorpay, {} as any)).rejects.toThrow();
    expect(health.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(health.updateOne).toHaveBeenCalledWith(
      { code: 'razorpay' },
      { $set: { blockedUntil: expect.any(Date) } },
    );
    expect(cashfree.createCheckout).not.toHaveBeenCalled();
  });
  it('does not count provider business errors toward failover', async () => {
    const { service, razorpay, health } = setup();
    razorpay.createCheckout.mockRejectedValue(
      new ProviderRequestError(false, false),
    );
    await expect(service.createCheckout(razorpay, {} as any)).rejects.toThrow();
    expect(health.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('rejects duplicate primary/fallback and unconfigured gateways', async () => {
    const { service, cashfree } = setup();
    await expect(
      service.update({
        primary: 'razorpay',
        fallback: 'razorpay',
        failureThreshold: 3,
        cooldownSeconds: 300,
      }),
    ).rejects.toThrow('different');
    cashfree.configured = false;
    await expect(
      service.update({
        primary: 'razorpay',
        fallback: 'cashfree',
        failureThreshold: 3,
        cooldownSeconds: 300,
      }),
    ).rejects.toThrow('Configure cashfree');
  });
});
