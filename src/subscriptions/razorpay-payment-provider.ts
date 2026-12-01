import { createHmac, timingSafeEqual } from 'crypto';
import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  BillingPaymentProvider,
  CheckoutRequest,
  NormalizedBillingEvent,
  ProviderRequestError,
} from './payment-provider';

/** Razorpay is the billing adapter; application code only sees the small BillingPaymentProvider contract. */
@Injectable()
export class RazorpayPaymentProvider extends BillingPaymentProvider {
  readonly code = 'razorpay';
  get configured() {
    return Boolean(
      process.env.RAZORPAY_KEY_ID &&
      process.env.RAZORPAY_KEY_SECRET &&
      process.env.RAZORPAY_WEBHOOK_SECRET,
    );
  }

  async createCheckout(request: CheckoutRequest): Promise<{
    sessionId: string;
    checkoutUrl: string;
    providerCustomerId?: string;
    providerSubscriptionId?: string;
    providerPlanId?: string;
  }> {
    this.assertApiConfigured();
    const notes = {
      subscription_id: request.subscriptionId,
      tenant_id: request.tenantId,
      invoice_id: request.invoiceId || '',
      payment_attempt_id: request.paymentAttemptId,
    };
    if (request.billingInterval && request.billingInterval !== 'one_time') {
      const period =
        request.billingInterval === 'yearly' ? 'yearly' : 'monthly';
      const planId =
        request.providerPlanId ||
        (await this.createRecurringPlan({
          planName: request.planName || request.productCode,
          amountMinorUnits: request.amountMinorUnits,
          currency: request.currency,
          billingInterval: period,
        }));
      const countVariable =
        period === 'yearly'
          ? 'RAZORPAY_YEARLY_SUBSCRIPTION_TOTAL_COUNT'
          : 'RAZORPAY_MONTHLY_SUBSCRIPTION_TOTAL_COUNT';
      const maximumCount = period === 'yearly' ? 100 : 1200;
      const configuredCount = process.env[countVariable];
      const totalCount =
        configuredCount === undefined ? maximumCount : Number(configuredCount);
      if (
        !Number.isSafeInteger(totalCount) ||
        totalCount < 1 ||
        totalCount > maximumCount
      ) {
        throw new ServiceUnavailableException({
          code: 'BILLING_CONFIGURATION_INVALID',
          message: `${countVariable} must be an integer between 1 and ${maximumCount}`,
        });
      }
      const payload: Record<string, unknown> = {
        // Razorpay requires a finite cycle count (maximum subscription duration: 100 years).
        plan_id: planId,
        total_count: totalCount,
        quantity: 1,
        customer_notify: false,
        notes,
      };
      if (request.trialEndsAt)
        payload.start_at = Math.floor(request.trialEndsAt.getTime() / 1000);
      const subscription = await this.request('/subscriptions', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (!subscription.short_url)
        throw new ServiceUnavailableException({
          code: 'RAZORPAY_CHECKOUT_URL_MISSING',
          message: 'Razorpay did not return a subscription checkout URL',
        });
      return {
        sessionId: subscription.id,
        checkoutUrl: subscription.short_url,
        providerCustomerId: subscription.customer_id,
        providerSubscriptionId: subscription.id,
        providerPlanId: planId,
      };
    }
    const link = await this.request('/payment_links', {
      method: 'POST',
      body: JSON.stringify({
        amount: request.amountMinorUnits,
        currency: request.currency.toUpperCase(),
        accept_partial: false,
        reference_id: request.paymentAttemptId.slice(-40),
        description: request.planName || `${request.productCode} subscription`,
        customer: {
          name: request.billingContact?.name,
          email: request.billingContact?.email,
          contact: request.billingContact?.phone,
        },
        notify: { sms: false, email: false },
        reminder_enable: false,
        notes,
        callback_url: request.successUrl || undefined,
        callback_method: request.successUrl ? 'get' : undefined,
      }),
    });
    if (!link.short_url)
      throw new ServiceUnavailableException({
        code: 'RAZORPAY_CHECKOUT_URL_MISSING',
        message: 'Razorpay did not return a payment link',
      });
    return {
      sessionId: link.id,
      checkoutUrl: link.short_url,
      providerCustomerId: link.customer_id,
    };
  }

  async verifyWebhook(
    payload: unknown,
    signature: string,
    rawBody?: Buffer,
    eventId?: string,
  ): Promise<NormalizedBillingEvent> {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || !signature || !rawBody)
      throw new UnauthorizedException(
        'Razorpay webhook signature or raw body is missing',
      );
    const expected = createHmac('sha256', secret).update(rawBody).digest();
    let received: Buffer;
    try {
      received = Buffer.from(signature, 'hex');
    } catch {
      throw new UnauthorizedException('Invalid Razorpay webhook signature');
    }
    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    )
      throw new UnauthorizedException('Invalid Razorpay webhook signature');
    const root: any = payload || {};
    const eventType = String(root.event || '');
    const entities = root.payload || {};
    const subscription = entities.subscription?.entity || {};
    const payment = entities.payment?.entity || {};
    const invoice =
      entities.invoice?.entity || entities.payment_link?.entity || {};
    const notes = subscription.notes || invoice.notes || payment.notes || {};
    const map: Record<string, string> = {
      'payment_link.paid': 'checkout.completed',
      'subscription.charged': 'checkout.completed',
      'invoice.paid': 'invoice.paid',
      'subscription.pending': 'invoice.payment_failed',
      'payment.failed': 'invoice.payment_failed',
      'subscription.halted': 'invoice.payment_failed',
      'subscription.cancelled': 'subscription.cancelled',
      'subscription.activated': 'subscription.activated',
      'subscription.completed': 'subscription.completed',
      'subscription.paused': 'subscription.paused',
      'subscription.resumed': 'subscription.activated',
      'refund.processed': 'refund.completed',
      'refund.failed': 'refund.failed',
    };
    const normalizedType = map[eventType] || 'ignored';
    if (!eventId || eventId.length > 200)
      throw new UnauthorizedException('Missing or invalid event ID');
    return {
      eventId,
      type: normalizedType,
      occurredAt: root.created_at,
      periodStartsAt: subscription.current_start || invoice.billing_start,
      periodEndsAt: subscription.current_end || invoice.billing_end,
      subscriptionId: notes.subscription_id,
      invoiceId: ['subscription.charged', 'invoice.paid'].includes(eventType)
        ? undefined
        : notes.invoice_id || undefined,
      paymentAttemptId: ['subscription.charged', 'invoice.paid'].includes(
        eventType,
      )
        ? undefined
        : notes.payment_attempt_id || undefined,
      providerReference:
        entities.refund?.entity?.id ||
        payment.id ||
        invoice.payment_id ||
        undefined,
      providerSubscriptionId:
        subscription.id ||
        invoice.subscription_id ||
        payment.subscription_id ||
        undefined,
      providerInvoiceId: invoice.id || payment.invoice_id || undefined,
      providerCustomerId: subscription.customer_id || invoice.customer_id,
      amountMinorUnits: payment.amount ?? invoice.amount_paid ?? invoice.amount,
      currency: payment.currency || invoice.currency,
    };
  }

  async createRefund(
    reference: string,
    amountMinorUnits: number,
    idempotencyKey: string,
  ): Promise<{ reference: string }> {
    const refund = await this.request(
      `/payments/${encodeURIComponent(reference)}/refund`,
      {
        method: 'POST',
        body: JSON.stringify({
          amount: amountMinorUnits,
          notes: { refund_request_id: idempotencyKey },
        }),
      },
    );
    return { reference: refund.id };
  }

  async cancelSubscription(
    reference: string,
    atPeriodEnd: boolean,
  ): Promise<void> {
    await this.request(
      `/subscriptions/${encodeURIComponent(reference)}/cancel`,
      {
        method: 'POST',
        body: JSON.stringify({ cancel_at_cycle_end: atPeriodEnd }),
      },
    );
  }

  async reactivateSubscription(reference: string): Promise<void> {
    await this.request(
      `/subscriptions/${encodeURIComponent(reference)}/cancel_scheduled_changes`,
      { method: 'POST', body: JSON.stringify({}) },
    );
  }

  async createRecurringPlan(input: {
    planName: string;
    amountMinorUnits: number;
    currency: string;
    billingInterval: string;
  }): Promise<string> {
    const period =
      input.billingInterval === 'yearly'
        ? 'yearly'
        : input.billingInterval === 'monthly'
          ? 'monthly'
          : input.billingInterval;
    const plan = await this.request('/plans', {
      method: 'POST',
      body: JSON.stringify({
        period,
        interval: 1,
        item: {
          name: input.planName,
          amount: input.amountMinorUnits,
          currency: input.currency.toUpperCase(),
          description: input.planName,
        },
      }),
    });
    return plan.id;
  }

  async scheduleSubscriptionPlan(
    subscriptionReference: string,
    planReference: string,
    effectiveAt: Date,
  ): Promise<void> {
    await this.request(
      `/subscriptions/${encodeURIComponent(subscriptionReference)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          plan_id: planReference,
          start_at: Math.floor(effectiveAt.getTime() / 1000),
          schedule_change_at: 'cycle_end',
          customer_notify: false,
        }),
      },
    );
  }

  private assertApiConfigured() {
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET)
      throw new ServiceUnavailableException({
        code: 'BILLING_PROVIDER_UNAVAILABLE',
        message: 'Razorpay API credentials are not configured',
      });
  }

  private async request(path: string, init: RequestInit): Promise<any> {
    const key = process.env.RAZORPAY_KEY_ID;
    const secret = process.env.RAZORPAY_KEY_SECRET;
    const base = (
      process.env.RAZORPAY_API_BASE_URL || 'https://api.razorpay.com/v1'
    ).replace(/\/$/, '');
    this.assertApiConfigured();
    if (
      process.env.NODE_ENV === 'production' &&
      base !== 'https://api.razorpay.com/v1'
    )
      throw new ServiceUnavailableException(
        'Invalid production billing API host',
      );
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        ...init,
        signal: AbortSignal.timeout(15000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`,
          ...(init.headers || {}),
        },
      });
    } catch {
      throw new ProviderRequestError(true, true);
    }
    const data: any = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new ProviderRequestError(
        response.status >= 500 || response.status === 429,
        response.status >= 500 || response.status === 409,
      );
    if (
      !data.id &&
      init.method === 'POST' &&
      !path.endsWith('cancel_scheduled_changes')
    )
      throw new ProviderRequestError(true, true);
    return data;
  }
}
