import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IsIn, IsInt, Max, Min } from 'class-validator';
import {
  BillingPaymentProvider,
  CheckoutRequest,
  ProviderRequestError,
} from './payment-provider';
import { RazorpayPaymentProvider } from './razorpay-payment-provider';
import { CashfreePaymentProvider } from './cashfree-payment-provider';
import {
  PaymentGatewayHealth,
  PaymentGatewaySettings,
} from './schemas/payment-gateway.schema';

export class UpdatePaymentGatewaysDto {
  @IsIn(['razorpay', 'cashfree']) primary: string;
  @IsIn(['razorpay', 'cashfree', 'none']) fallback: string;
  @IsInt() @Min(2) @Max(20) failureThreshold: number;
  @IsInt() @Min(60) @Max(3600) cooldownSeconds: number;
}

@Injectable()
export class PaymentGatewaysService {
  constructor(
    private readonly razorpay: RazorpayPaymentProvider,
    private readonly cashfree: CashfreePaymentProvider,
    @InjectModel(PaymentGatewaySettings.name)
    private readonly settings: Model<PaymentGatewaySettings>,
    @InjectModel(PaymentGatewayHealth.name)
    private readonly health: Model<PaymentGatewayHealth>,
  ) {}

  provider(code: string): BillingPaymentProvider {
    if (code === 'razorpay') return this.razorpay;
    if (code === 'cashfree') return this.cashfree;
    throw new NotFoundException('Payment provider not found');
  }
  async isConfigured() {
    const settings = await this.configuration();
    return [settings.primary, settings.fallback].some(
      (code) => code !== 'none' && this.provider(code).configured,
    );
  }
  async configuration() {
    return (
      (await this.settings.findOne({ key: 'billing' }).lean().exec()) || {
        primary: ['razorpay', 'cashfree'].includes(
          process.env.BILLING_PROVIDER_CODE || '',
        )
          ? process.env.BILLING_PROVIDER_CODE!
          : 'none',
        fallback: 'none',
        failureThreshold: 3,
        cooldownSeconds: 300,
      }
    );
  }
  async overview() {
    const config = await this.configuration();
    const health = await this.health.find().lean().exec();
    return {
      ...config,
      providers: [this.razorpay, this.cashfree].map((provider) => ({
        code: provider.code,
        configured: provider.configured,
        environment:
          provider.code === 'cashfree' ? this.cashfree.environment : undefined,
        health: health.find((item) => item.code === provider.code) || null,
      })),
    };
  }
  async update(input: UpdatePaymentGatewaysDto) {
    if (input.primary === input.fallback)
      throw new BadRequestException(
        'Primary and fallback gateways must be different',
      );
    for (const code of [input.primary, input.fallback].filter(
      (value) => value !== 'none',
    ))
      if (!this.provider(code).configured)
        throw new BadRequestException(
          `Configure ${code} API credentials and webhook secret on the server first`,
        );
    await this.settings
      .findOneAndUpdate(
        { key: 'billing' },
        { $set: input },
        { upsert: true, runValidators: true },
      )
      .exec();
    return this.overview();
  }
  async select(input: CheckoutRequest): Promise<BillingPaymentProvider> {
    const config = await this.configuration();
    for (const code of [config.primary, config.fallback]) {
      if (code === 'none') continue;
      const provider = this.provider(code);
      const health = await this.health.findOne({ code }).lean().exec();
      if (
        !provider.configured ||
        (health?.blockedUntil && health.blockedUntil > new Date())
      )
        continue;
      // A customer/configuration validation error does not trigger failover.
      provider.validateCheckout(input);
      return provider;
    }
    throw new ServiceUnavailableException(
      'Payment gateways are temporarily unavailable. Try again later.',
    );
  }
  async createCheckout(
    provider: BillingPaymentProvider,
    input: CheckoutRequest,
  ) {
    try {
      const result = await provider.createCheckout(input);
      await this.health
        .updateOne(
          { code: provider.code },
          { $set: { failures: 0, blockedUntil: null, windowStartedAt: null } },
        )
        .exec();
      return result;
    } catch (error) {
      if (error instanceof ProviderRequestError && error.infrastructureFailure)
        await this.failure(provider.code);
      throw error;
    }
  }
  private async failure(code: string) {
    const config = await this.configuration();
    const now = new Date();
    const cutoff = new Date(now.getTime() - config.cooldownSeconds * 1000);
    // Atomic pipeline works across API replicas, avoiding a per-process circuit breaker.
    const update = [
      {
        $set: {
          code,
          failures: {
            $cond: [
              { $gte: ['$windowStartedAt', cutoff] },
              { $add: [{ $ifNull: ['$failures', 0] }, 1] },
              1,
            ],
          },
          windowStartedAt: {
            $cond: [
              { $gte: ['$windowStartedAt', cutoff] },
              '$windowStartedAt',
              now,
            ],
          },
          lastFailureAt: now,
        },
      },
    ];
    let record: any;
    try {
      record = await this.health
        .findOneAndUpdate({ code }, update, {
          upsert: true,
          returnDocument: 'after',
          updatePipeline: true,
        })
        .lean()
        .exec();
    } catch (error) {
      if ((error as any)?.code !== 11000) throw error;
      record = await this.health
        .findOneAndUpdate({ code }, update, {
          returnDocument: 'after',
          updatePipeline: true,
        })
        .lean()
        .exec();
    }
    if (record && record.failures >= config.failureThreshold)
      await this.health
        .updateOne(
          { code },
          {
            $set: {
              blockedUntil: new Date(
                now.getTime() + config.cooldownSeconds * 1000,
              ),
            },
          },
        )
        .exec();
  }
}
