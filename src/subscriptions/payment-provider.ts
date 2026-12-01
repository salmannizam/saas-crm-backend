import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

export interface CheckoutRequest {
  subscriptionId: string;
  tenantId: string;
  productCode: string;
  amountMinorUnits: number;
  currency: string;
  invoiceId: string;
  paymentAttemptId: string;
  successUrl: string;
  cancelUrl: string;
  billingInterval?: string;
  planName?: string;
  billingContact?: { name: string; email: string; phone?: string };
  trialEndsAt?: Date | null;
  providerPlanId?: string;
}

export interface CheckoutResult {
  sessionId: string;
  checkoutUrl?: string;
  providerCustomerId?: string;
  providerSubscriptionId?: string;
  providerPlanId?: string;
  cashfreeSessionId?: string;
  checkoutType?: 'subscription' | 'order';
  environment?: 'sandbox' | 'production';
}

export interface RefundContext {
  providerSubscriptionId?: string;
  providerInvoiceId?: string;
  providerPaymentId?: string;
  currency: string;
}

/** Transport failures may have committed remotely. Never retry these with another gateway. */
export class ProviderRequestError extends ServiceUnavailableException {
  constructor(
    readonly infrastructureFailure: boolean,
    readonly outcomeUnknown: boolean,
  ) {
    super({
      code: outcomeUnknown
        ? 'PAYMENT_RECONCILIATION_REQUIRED'
        : 'PAYMENT_PROVIDER_REJECTED',
      message: outcomeUnknown
        ? 'Payment outcome needs reconciliation. Do not create another payment.'
        : 'Payment provider rejected this request. Check billing configuration.',
    });
  }
}

export interface NormalizedBillingEvent {
  providerCode?: string;
  providerPaymentId?: string;
  eventId: string;
  occurredAt?: number;
  periodStartsAt?: number;
  periodEndsAt?: number;
  type: string;
  subscriptionId?: string;
  invoiceId?: string;
  paymentAttemptId?: string;
  providerReference?: string;
  providerSubscriptionId?: string;
  providerInvoiceId?: string;
  providerCustomerId?: string;
  amountMinorUnits?: number;
  currency?: string;
}

export abstract class BillingPaymentProvider {
  abstract readonly code: string;
  abstract readonly configured: boolean;
  validateCheckout(_request: CheckoutRequest): void {}
  abstract createCheckout(request: CheckoutRequest): Promise<CheckoutResult>;
  abstract verifyWebhook(
    payload: unknown,
    signature: string,
    rawBody?: Buffer,
    eventId?: string,
    timestamp?: string,
  ): Promise<NormalizedBillingEvent>;
  abstract createRefund(
    reference: string,
    amountMinorUnits: number,
    idempotencyKey: string,
    context?: RefundContext,
  ): Promise<{ reference: string }>;
  async cancelSubscription(
    _reference: string,
    _atPeriodEnd: boolean,
  ): Promise<void> {
    throw new BadRequestException(
      'This operation is not supported by this payment provider',
    );
  }
  async reactivateSubscription(_reference: string): Promise<void> {
    throw new BadRequestException(
      'This operation is not supported by this payment provider',
    );
  }
  async createRecurringPlan(_input: {
    planName: string;
    amountMinorUnits: number;
    currency: string;
    billingInterval: string;
  }): Promise<string> {
    throw new ServiceUnavailableException(
      'Recurring plans are not supported by this provider',
    );
  }
  async scheduleSubscriptionPlan(
    _subscriptionReference: string,
    _planReference: string,
    _effectiveAt: Date,
  ): Promise<void> {
    throw new BadRequestException(
      'This operation is not supported by this payment provider',
    );
  }
}

@Injectable()
export class UnconfiguredBillingPaymentProvider extends BillingPaymentProvider {
  readonly code = process.env.BILLING_PROVIDER_CODE || 'unconfigured';
  readonly configured = false;
  async createCheckout(): Promise<{ sessionId: string; checkoutUrl: string }> {
    throw new ServiceUnavailableException({
      code: 'BILLING_PROVIDER_UNAVAILABLE',
      message: 'Online checkout is not configured yet',
    });
  }
  async verifyWebhook(): Promise<NormalizedBillingEvent> {
    throw new UnauthorizedException(
      'Billing webhook provider is not configured',
    );
  }
  async createRefund(): Promise<{ reference: string }> {
    throw new ServiceUnavailableException({
      code: 'BILLING_PROVIDER_UNAVAILABLE',
      message: 'Refund processing is not configured yet',
    });
  }
}
