import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import {
  BillingPaymentProvider,
  CheckoutRequest,
  CheckoutResult,
  NormalizedBillingEvent,
  ProviderRequestError,
  RefundContext,
} from './payment-provider';

/** Cashfree PG v2025-01-01. All payment credentials are collected by hosted checkout. */
@Injectable()
export class CashfreePaymentProvider extends BillingPaymentProvider {
  readonly code = 'cashfree';
  get configured() {
    return Boolean(
      process.env.CASHFREE_CLIENT_ID &&
      process.env.CASHFREE_CLIENT_SECRET &&
      process.env.CASHFREE_WEBHOOK_SECRET &&
      ['sandbox', 'production'].includes(process.env.CASHFREE_ENV || 'sandbox'),
    );
  }
  get environment(): 'sandbox' | 'production' {
    return process.env.CASHFREE_ENV === 'production' ? 'production' : 'sandbox';
  }

  validateCheckout(input: CheckoutRequest) {
    if (input.currency.toUpperCase() !== 'INR')
      throw new BadRequestException(
        'Cashfree checkout in this application supports INR. Use Razorpay for this currency.',
      );
    if (
      !input.billingContact?.name ||
      !input.billingContact.email ||
      !/^\+?[0-9]{10,15}$/.test(input.billingContact.phone || '')
    )
      throw new BadRequestException(
        'Cashfree requires a billing name, email and valid phone number including country code if applicable.',
      );
    if (
      !['one_time', 'monthly', 'yearly'].includes(
        input.billingInterval || 'one_time',
      )
    )
      throw new BadRequestException('Unsupported billing interval');
    if (
      !Number.isSafeInteger(input.amountMinorUnits) ||
      input.amountMinorUnits <= 0
    )
      throw new BadRequestException('Invalid checkout amount');
  }

  async createCheckout(input: CheckoutRequest): Promise<CheckoutResult> {
    this.validateCheckout(input);
    const id = `crm_${input.paymentAttemptId}`;
    const tags = {
      subscription_id: input.subscriptionId,
      tenant_id: input.tenantId,
      invoice_id: input.invoiceId,
      payment_attempt_id: input.paymentAttemptId,
    };
    const contact = input.billingContact!;
    const customer = {
      customer_name: contact.name,
      customer_email: contact.email,
      customer_phone: contact.phone,
    };
    const recurring =
      input.billingInterval && input.billingInterval !== 'one_time';
    const apiUrl = (process.env.PUBLIC_API_URL || '').replace(/\/$/, '');
    if (
      !apiUrl ||
      (process.env.NODE_ENV === 'production' && !apiUrl.startsWith('https://'))
    )
      throw new ServiceUnavailableException(
        'PUBLIC_API_URL must be the externally accessible API base URL, using HTTPS in production',
      );
    const returnUrl = `${apiUrl}/billing/return/cashfree/${input.tenantId}`;
    if (recurring) {
      const cycles = this.positiveInteger(
        'CASHFREE_SUBSCRIPTION_MAX_CYCLES',
        120,
        1200,
      );
      // Leave time for mandate authorization / required bank pre-debit notification.
      const leadDays = this.positiveInteger(
        'CASHFREE_FIRST_CHARGE_LEAD_DAYS',
        4,
        30,
      );
      const firstCharge = new Date(
        Math.max(
          Date.now() + leadDays * 86400000,
          input.trialEndsAt?.getTime() || 0,
        ),
      );
      const expiry = new Date(firstCharge);
      expiry.setUTCFullYear(
        expiry.getUTCFullYear() +
          Math.ceil(cycles / (input.billingInterval === 'yearly' ? 1 : 12)) +
          1,
      );
      const result = await this.request(
        '/subscriptions',
        {
          subscription_id: id,
          customer_details: customer,
          plan_details: {
            plan_name: input.planName || input.productCode,
            plan_type: 'PERIODIC',
            plan_amount: input.amountMinorUnits / 100,
            plan_max_amount: input.amountMinorUnits / 100,
            plan_max_cycles: cycles,
            plan_intervals: 1,
            plan_currency: 'INR',
            plan_interval_type:
              input.billingInterval === 'yearly' ? 'YEAR' : 'MONTH',
          },
          authorization_details: {
            authorization_amount:
              this.positiveInteger(
                'CASHFREE_AUTH_AMOUNT_MINOR_UNITS',
                100,
                10000,
              ) / 100,
            authorization_amount_refund: true,
          },
          subscription_first_charge_time: firstCharge.toISOString(),
          subscription_expiry_time: expiry.toISOString(),
          subscription_meta: { return_url: returnUrl },
          subscription_tags: tags,
        },
        input.paymentAttemptId,
      );
      if (!result.subscription_session_id || result.subscription_id !== id)
        throw new ProviderRequestError(true, true);
      return {
        sessionId: id,
        providerSubscriptionId: id,
        cashfreeSessionId: result.subscription_session_id,
        checkoutType: 'subscription',
        environment: this.environment,
      };
    }
    const result = await this.request(
      '/orders',
      {
        order_id: id,
        order_amount: input.amountMinorUnits / 100,
        order_currency: 'INR',
        customer_details: { ...customer, customer_id: input.tenantId },
        order_meta: { return_url: returnUrl },
        order_tags: tags,
      },
      input.paymentAttemptId,
    );
    if (!result.payment_session_id || result.order_id !== id)
      throw new ProviderRequestError(true, true);
    return {
      sessionId: id,
      providerCustomerId: input.tenantId,
      cashfreeSessionId: result.payment_session_id,
      checkoutType: 'order',
      environment: this.environment,
    };
  }

  async verifyWebhook(
    payload: unknown,
    signature: string,
    rawBody?: Buffer,
    _eventId?: string,
    timestamp?: string,
  ): Promise<NormalizedBillingEvent> {
    const secret = process.env.CASHFREE_WEBHOOK_SECRET;
    if (
      !secret ||
      !rawBody ||
      !signature ||
      !timestamp ||
      !/^\d{10,16}$/.test(timestamp)
    )
      throw new UnauthorizedException('Missing Cashfree webhook signature');
    const expected = createHmac('sha256', secret)
      .update(timestamp)
      .update(rawBody)
      .digest();
    const actual = Buffer.from(signature, 'base64');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw new UnauthorizedException('Invalid Cashfree webhook signature');
    // Delayed provider retries are valid: replay protection is the persistent event/payment ledger.
    const root: any = payload || {};
    const data = root.data || {};
    const details = data.subscription_details || {};
    const order = data.order || {};
    const payment = data.payment || data;
    const refund = data.refund || data;
    const eventId = createHash('sha256').update(rawBody).digest('hex');
    const occurredAt = Date.parse(root.event_time) / 1000;
    let type = 'ignored';
    if (
      root.type === 'PAYMENT_SUCCESS_WEBHOOK' &&
      payment.payment_status === 'SUCCESS'
    )
      type = 'checkout.completed';
    if (root.type === 'PAYMENT_FAILED_WEBHOOK') type = 'invoice.payment_failed';
    if (
      root.type === 'SUBSCRIPTION_PAYMENT_SUCCESS' &&
      data.payment_type === 'CHARGE' &&
      data.payment_status === 'SUCCESS'
    )
      type = 'invoice.paid';
    if (
      root.type === 'SUBSCRIPTION_PAYMENT_FAILED' &&
      data.payment_type === 'CHARGE'
    )
      type = 'invoice.payment_failed';
    if (root.type === 'SUBSCRIPTION_STATUS_CHANGED') {
      type =
        (
          {
            ACTIVE: 'subscription.activated',
            CANCELLED: 'subscription.cancelled',
            CUSTOMER_CANCELLED: 'subscription.cancelled',
            COMPLETED: 'subscription.completed',
            EXPIRED: 'subscription.completed',
            PAUSED: 'subscription.paused',
            CUSTOMER_PAUSED: 'subscription.paused',
            ON_HOLD: 'invoice.payment_failed',
          } as Record<string, string>
        )[details.subscription_status || data.subscription_status] || 'ignored';
    }
    if (
      ['SUBSCRIPTION_REFUND_STATUS', 'REFUND_STATUS_WEBHOOK'].includes(
        root.type,
      )
    )
      type =
        refund.refund_status === 'SUCCESS'
          ? 'refund.completed'
          : ['FAILED', 'CANCELLED'].includes(refund.refund_status)
            ? 'refund.failed'
            : 'ignored';
    const tags = order.order_tags || {};
    const schedule = Date.parse(data.payment_schedule_date) / 1000;
    if (type === 'invoice.paid' && !Number.isFinite(schedule))
      throw new BadRequestException(
        'Cashfree charge is missing its billing schedule date',
      );
    return {
      eventId,
      type,
      occurredAt: Number.isFinite(occurredAt) ? occurredAt : undefined,
      subscriptionId: tags.subscription_id,
      invoiceId: tags.invoice_id,
      paymentAttemptId:
        type.startsWith('refund.') &&
        /^crm_[a-f0-9]{24}$/.test(refund.refund_id || '')
          ? refund.refund_id.slice(4)
          : tags.payment_attempt_id ||
            (/^crm_[a-f0-9]{24}$/.test(order.order_id || '')
              ? order.order_id.slice(4)
              : undefined),
      providerSubscriptionId: data.subscription_id || details.subscription_id,
      providerReference: type.startsWith('refund.')
        ? refund.cf_refund_id
        : payment.cf_payment_id === undefined
          ? undefined
          : String(payment.cf_payment_id),
      providerPaymentId: data.payment_id,
      providerInvoiceId:
        order.order_id ||
        (data.cf_order_id ? String(data.cf_order_id) : undefined),
      amountMinorUnits: Number.isFinite(Number(payment.payment_amount))
        ? Math.round(Number(payment.payment_amount) * 100)
        : undefined,
      currency: payment.payment_currency || order.order_currency,
      periodStartsAt: Number.isFinite(schedule) ? schedule : undefined,
    };
  }

  async createRefund(
    reference: string,
    amountMinorUnits: number,
    idempotencyKey: string,
    context?: RefundContext,
  ): Promise<{ reference: string }> {
    if (context?.currency !== 'INR')
      throw new BadRequestException('Cashfree refunds require an INR payment');
    const body: any = {
      refund_id: `crm_${idempotencyKey}`,
      refund_amount: amountMinorUnits / 100,
      refund_note: 'Subscription refund',
      refund_speed: 'STANDARD',
    };
    let path: string;
    if (context.providerSubscriptionId) {
      if (!context.providerPaymentId)
        throw new BadRequestException('Cashfree payment reference is missing');
      path = `/subscriptions/${encodeURIComponent(context.providerSubscriptionId)}/refunds`;
      Object.assign(body, {
        subscription_id: context.providerSubscriptionId,
        payment_id: context.providerPaymentId,
        cf_payment_id: reference,
      });
    } else {
      if (!context.providerInvoiceId)
        throw new BadRequestException('Cashfree order reference is missing');
      path = `/orders/${encodeURIComponent(context.providerInvoiceId)}/refunds`;
    }
    const result = await this.request(path, body, idempotencyKey);
    if (!result.cf_refund_id) throw new ProviderRequestError(true, true);
    return { reference: String(result.cf_refund_id) };
  }

  async cancelSubscription(reference: string, _atPeriodEnd: boolean) {
    // Cancel the mandate now; application retains already paid access until period end.
    await this.request(
      `/subscriptions/${encodeURIComponent(reference)}/manage`,
      { subscription_id: reference, action: 'CANCEL' },
      `cancel:${reference}`,
    );
  }

  private positiveInteger(name: string, fallback: number, max: number) {
    const value = Number(process.env[name] || fallback);
    if (!Number.isSafeInteger(value) || value < 1 || value > max)
      throw new ServiceUnavailableException(`Invalid ${name}`);
    return value;
  }

  private async request(
    path: string,
    body: unknown,
    key: string,
  ): Promise<any> {
    if (!this.configured)
      throw new ServiceUnavailableException(
        'Cashfree credentials and webhook secret must be configured',
      );
    const hash = createHash('sha256')
      .update(`cashfree:${path}:${key}`)
      .digest('hex');
    const idempotency = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const base =
      this.environment === 'production'
        ? 'https://api.cashfree.com/pg'
        : 'https://sandbox.cashfree.com/pg';
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': process.env.CASHFREE_CLIENT_ID!,
          'x-client-secret': process.env.CASHFREE_CLIENT_SECRET!,
          'x-api-version': '2025-01-01',
          'x-idempotency-key': idempotency,
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new ProviderRequestError(true, true);
    }
    if (!response.ok)
      throw new ProviderRequestError(
        response.status >= 500 || response.status === 429,
        response.status >= 500 || response.status === 409,
      );
    try {
      return await response.json();
    } catch {
      throw new ProviderRequestError(true, true);
    }
  }
}
