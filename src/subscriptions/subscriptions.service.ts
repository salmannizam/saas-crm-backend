import { requiresSubscription } from './subscription-policy';
import { PlatformStaff } from '../platform/schemas/platform.schema';
import { PaymentGatewaysService } from './payment-gateways.service';
import { CheckoutRequest, ProviderRequestError } from './payment-provider';
import { tenantWrite } from '../common/tenancy/tenant-write';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { CatalogService } from '../catalog/catalog.service';
import { BillingInvoice } from './schemas/billing-invoice.schema';
import { BillingPaymentAttempt } from './schemas/payment-attempt.schema';
import { BillingWebhookEvent } from './schemas/billing-webhook-event.schema';
import { TenantSubscription } from './schemas/tenant-subscription.schema';
import {
  BillingContactDto,
  ChangeSubscriptionPlanDto,
  StartSubscriptionDto,
} from './dto/start-subscription.dto';
import { NormalizedBillingEvent } from './payment-provider';
import { Membership } from '../memberships/schemas/membership.schema';
import { Tenant } from '../tenants/schemas/tenant.schema';
import { Office } from '../offices/schemas/office.schema';
import { File } from '../files/schemas/file.schema';
import { RefundDto } from './dto/refund.dto';
import {
  ENTITLEMENT_DEFINITIONS,
  PLAN_BUSINESS_TYPES,
  PlanBusinessType,
} from '../catalog/catalog.constants';
import { Lead } from '../leads/schemas/lead.schema';
import { Invitation } from '../memberships/schemas/invitation.schema';
import { TenantUsageCounter } from './schemas/tenant-usage-counter.schema';
import { TenantEvent } from '../tenants/schemas/tenant-event.schema';

const OPEN_STATES = [
  'incomplete',
  'trial',
  'active',
  'past_due',
  'grace_period',
] as const;

@Injectable()
export class SubscriptionsService {
  constructor(
    @InjectModel(PlatformStaff.name)
    private readonly platformStaff: Model<PlatformStaff>,
    @InjectModel(TenantSubscription.name)
    private readonly subscriptionModel: Model<TenantSubscription>,
    @InjectModel(BillingInvoice.name)
    private readonly invoiceModel: Model<BillingInvoice>,
    @InjectModel(BillingPaymentAttempt.name)
    private readonly attemptModel: Model<BillingPaymentAttempt>,
    @InjectModel(BillingWebhookEvent.name)
    private readonly webhookModel: Model<BillingWebhookEvent>,
    @InjectModel(Tenant.name) private readonly tenantModel: Model<Tenant>,
    @InjectModel(Membership.name)
    private readonly membershipModel: Model<Membership>,
    @InjectModel(Office.name) private readonly officeModel: Model<Office>,
    @InjectModel(File.name) private readonly fileModel: Model<File>,
    @InjectModel(Lead.name) private readonly leadModel: Model<Lead>,
    @InjectModel(Invitation.name)
    private readonly invitationModel: Model<Invitation>,
    @InjectModel(TenantUsageCounter.name)
    private readonly usageCounterModel: Model<TenantUsageCounter>,
    @InjectModel(TenantEvent.name)
    private readonly tenantEventModel: Model<TenantEvent>,
    private readonly catalogService: CatalogService,
    private readonly paymentProvider: PaymentGatewaysService,
  ) {}

  withResourceWrite<T>(tenantId: string, work: () => Promise<T>): Promise<T> {
    return tenantWrite(this.tenantModel, tenantId, work);
  }

  async workspaceFeatures(tenantId: string) {
    const subscription = await this.subscriptionModel
      .findOne({
        tenantId,
        productCode: 'CRM',
        isCurrent: true,
        status: { $in: ['active', 'trial', 'grace_period'] },
      })
      .lean()
      .exec();
    const enforce =
      !!(await this.hasAnySubscription(tenantId)) || requiresSubscription();
    if (!enforce) return null;
    if (!subscription) return {};
    try {
      this.assertCurrentAccess(subscription);
    } catch {
      return {};
    }
    return Object.fromEntries(
      subscription.currentPlan.entitlements
        .filter((entry) => entry.type === 'feature')
        .map((entry) => [entry.key, entry.value === true]),
    );
  }

  async overview(tenantId: string, actorId: string, productCode?: string) {
    await this.assertBillingOwner(tenantId, actorId);
    const filter: any = { tenantId };
    if (productCode) filter.productCode = productCode.toUpperCase();
    const subscriptions = await this.subscriptionModel
      .find(filter)
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    const selected = productCode
      ? subscriptions.find((item: any) => OPEN_STATES.includes(item.status)) ||
        subscriptions[0]
      : subscriptions.find((item: any) => OPEN_STATES.includes(item.status));
    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const [
      activeSeats,
      activeOffices,
      storageBytes,
      monthlyLeads,
      monthlyApiCalls,
    ] = await Promise.all([
      this.getReservedSeatCount(tenantId),
      this.officeModel.countDocuments({ tenantId, status: 'active' }),
      this.fileModel
        .aggregate([
          { $match: { tenantId: new Types.ObjectId(tenantId) } },
          { $group: { _id: null, total: { $sum: '$fileSize' } } },
        ])
        .then((rows: any[]) => rows[0]?.total || 0),
      this.leadModel.countDocuments({
        tenantId,
        createdAt: { $gte: monthStart },
      }),
      this.usageCounterModel
        .findOne({
          tenantId,
          productCode: productCode?.toUpperCase() || 'CRM',
          key: 'api_calls_per_month',
          periodStart: monthStart,
        })
        .lean()
        .exec()
        .then((counter: any) => counter?.value || 0),
    ]);
    const invoices = await this.invoiceModel
      .find({ tenantId })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean()
      .exec();
    const attempts = await this.attemptModel
      .find({ tenantId })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean()
      .exec();
    return {
      success: true,
      data: {
        subscription: selected ? this.presentSubscription(selected) : null,
        subscriptions: subscriptions.map((item: any) =>
          this.presentSubscription(item),
        ),
        usage: {
          seats: activeSeats,
          offices: activeOffices,
          storageBytes,
          leadsPerMonth: monthlyLeads,
          apiCallsPerMonth: monthlyApiCalls,
        },
        limits: selected?.currentPlan?.entitlements || [],
        invoices: invoices.map((item: any) => this.presentInvoice(item)),
        paymentAttempts: attempts.map((item: any) => this.presentAttempt(item)),
        paymentProviderConfigured: await this.paymentProvider.isConfigured(),
      },
    };
  }

  private async companyBusinessType(
    tenantId: string,
  ): Promise<PlanBusinessType> {
    const company = await this.tenantModel
      .findById(tenantId)
      .select('settings.customization')
      .lean()
      .exec();
    if (!company) throw new NotFoundException('Company not found');
    const customization = company.settings?.customization as
      | { businessType?: string }
      | undefined;
    const businessType = customization?.businessType ?? 'general';
    if (!PLAN_BUSINESS_TYPES.includes(businessType as PlanBusinessType))
      throw new BadRequestException(
        'Company industry is unsupported; update company configuration before selecting a plan',
      );
    return businessType as PlanBusinessType;
  }

  async eligiblePlans(tenantId: string, productCode?: string) {
    const businessType = await this.companyBusinessType(tenantId);
    return {
      success: true,
      data: await this.catalogService.listPlans(productCode, businessType),
    };
  }

  private async assertPlanIndustry(
    tenantId: string,
    plan: { eligibleBusinessTypes?: string[] },
  ) {
    const businessType = await this.companyBusinessType(tenantId);
    if (
      !Array.isArray(plan.eligibleBusinessTypes) ||
      !plan.eligibleBusinessTypes.includes(businessType)
    ) {
      throw new ForbiddenException({
        code: 'PLAN_INDUSTRY_MISMATCH',
        message:
          'This plan is not available for your company industry. Choose an eligible plan.',
      });
    }
  }

  async start(tenantId: string, actorId: string, dto: StartSubscriptionDto) {
    await this.assertBillingOwner(tenantId, actorId);
    const plan: any = await this.catalogService.getPlan(dto.planId);
    await this.assertPlanIndustry(tenantId, plan);
    const productCode = String(plan.productCode).toUpperCase();
    const current = await this.subscriptionModel.findOne({
      tenantId,
      productCode,
      isCurrent: true,
    });
    if (current)
      throw new ConflictException({
        code: 'SUBSCRIPTION_ALREADY_EXISTS',
        message:
          'This company already has an active subscription for this product',
      });

    const now = new Date();
    const terms = this.toTerms(plan);
    const usedTrial = await this.subscriptionModel.exists({
      tenantId,
      productCode,
      trialEndsAt: { $ne: null },
    });
    const trialEndsAt =
      plan.trialPolicy?.enabled && !usedTrial
        ? this.addDays(now, plan.trialPolicy.days)
        : null;
    const free = plan.priceMinorUnits === 0;
    const status = trialEndsAt ? 'trial' : free ? 'active' : 'incomplete';
    let subscription: any;
    try {
      subscription = await tenantWrite(this.tenantModel, tenantId, async () => {
        await this.assertPlanIndustry(tenantId, plan);
        return this.subscriptionModel.create({
          tenantId: new Types.ObjectId(tenantId),
          productCode,
          currentPlan: terms,
          planHistory: [
            {
              planId: terms.planId,
              terms,
              effectiveAt: now,
              reason: 'initial',
            },
          ],
          status,
          billingContact: this.contact(dto.billingContact),
          trialEndsAt,
          currentPeriodStartsAt: now,
          currentPeriodEndsAt:
            trialEndsAt || this.nextPeriod(now, terms.billingInterval),
        });
      });
    } catch (error) {
      if ((error as any)?.code === 11000)
        throw new ConflictException({
          code: 'SUBSCRIPTION_ALREADY_EXISTS',
          message: 'This company already has a subscription for this product',
        });
      throw error;
    }

    await this.recordBillingEvent(
      tenantId,
      actorId,
      'billing_subscription_started',
      {
        subscriptionId: String(subscription._id),
        productCode,
        planCode: terms.planCode,
      },
    );
    if (trialEndsAt) {
      if (free || terms.billingInterval === 'one_time')
        return {
          success: true,
          data: {
            subscription: this.presentSubscription(subscription),
            checkoutUrl: null,
          },
        };
      const invoice = await this.createInvoice(
        subscription,
        terms.priceMinorUnits,
        now,
      );
      invoice.dueAt = trialEndsAt;
      await invoice.save();
      return this.beginCheckout(subscription, invoice, invoice.totalMinorUnits);
    }
    const invoice = await this.createInvoice(
      subscription,
      terms.priceMinorUnits,
      now,
    );
    if (free) {
      invoice.status = 'paid';
      invoice.paidMinorUnits = 0;
      invoice.paidAt = now;
      await invoice.save();
      return {
        success: true,
        data: {
          subscription: this.presentSubscription(subscription),
          invoice: this.presentInvoice(invoice),
          checkoutUrl: null,
        },
      };
    }
    return this.beginCheckout(subscription, invoice, invoice.totalMinorUnits);
  }

  async changePlan(
    tenantId: string,
    actorId: string,
    subscriptionId: string,
    dto: ChangeSubscriptionPlanDto,
  ) {
    await this.assertBillingOwner(tenantId, actorId);
    const target: any = await this.catalogService.getPlan(dto.planId);
    await tenantWrite(this.tenantModel, tenantId, async () => {
      const current = await this.findSubscription(tenantId, subscriptionId);
      if (current.planChangePending)
        throw new ConflictException(
          'A plan change is awaiting completion or provider reconciliation',
        );
      await this.assertPlanIndustry(tenantId, target);
      current.planChangePending = true;
      await current.save();
    });
    try {
      const result = await this.changePlanReserved(
        tenantId,
        actorId,
        subscriptionId,
        dto,
      );
      await this.subscriptionModel.updateOne(
        { _id: subscriptionId, tenantId },
        { $set: { planChangePending: false } },
      );
      if (result.data) result.data.planChangePending = false;
      return result;
    } catch (error) {
      // Known validation failures made no provider mutation. Unknown failures need reconciliation.
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        (error instanceof ProviderRequestError && !error.outcomeUnknown)
      )
        await this.subscriptionModel.updateOne(
          { _id: subscriptionId, tenantId },
          { $set: { planChangePending: false } },
        );
      throw error;
    }
  }

  private async changePlanReserved(
    tenantId: string,
    actorId: string,
    subscriptionId: string,
    dto: ChangeSubscriptionPlanDto,
  ) {
    await this.assertBillingOwner(tenantId, actorId);
    const subscription = await this.findSubscription(tenantId, subscriptionId);
    if (!['active', 'trial'].includes(subscription.status))
      throw new ConflictException(
        'Only an active or trial subscription can change plans',
      );
    const target: any = await this.catalogService.getPlan(dto.planId);
    await this.assertPlanIndustry(tenantId, target);
    if (String(target.productCode).toUpperCase() !== subscription.productCode)
      throw new BadRequestException(
        'The replacement plan must be for the same product',
      );
    const scheduledFor = subscription.currentPeriodEndsAt;
    if (!scheduledFor || scheduledFor <= new Date())
      throw new ConflictException(
        'A billing period end is not available for this subscription',
      );
    if (dto.effective === 'immediate')
      throw new BadRequestException({
        code: 'PRORATION_POLICY_REQUIRED',
        message:
          'Plan changes are scheduled for the next billing period until proration is configured',
      });
    if (
      subscription.providerCode === 'cashfree' &&
      subscription.providerSubscriptionId
    )
      throw new BadRequestException(
        'Scheduled plan changes are not supported for Cashfree subscriptions. Cancel renewal and choose the new plan after the paid period ends.',
      );
    const targetTerms = this.toTerms(target);
    if (
      subscription.providerCode === 'razorpay' &&
      subscription.providerSubscriptionId
    ) {
      if (
        targetTerms.billingInterval === 'one_time' ||
        targetTerms.currency !== subscription.currentPlan.currency
      )
        throw new BadRequestException(
          'Razorpay plan changes must keep a recurring interval and currency',
        );
      const tax = Math.round(
        (targetTerms.priceMinorUnits * targetTerms.taxRateBps) / 10000,
      );
      const amount = targetTerms.priceMinorUnits + tax;
      let planId = await this.catalogService.getRazorpayPlanId(
        String(target._id),
        amount,
      );
      if (!planId) {
        planId = await this.paymentProvider
          .provider(subscription.providerCode)
          .createRecurringPlan({
            planName: targetTerms.planName,
            amountMinorUnits: targetTerms.priceMinorUnits + tax,
            currency: targetTerms.currency,
            billingInterval: targetTerms.billingInterval,
          });
        planId = await this.catalogService.saveRazorpayPlanId(
          String(target._id),
          planId,
          amount,
        );
      }
      await this.paymentProvider
        .provider(subscription.providerCode)
        .scheduleSubscriptionPlan(
          subscription.providerSubscriptionId,
          planId,
          scheduledFor,
        );
      targetTerms.providerPlanId = planId;
    }
    subscription.scheduledPlan = targetTerms as any;
    subscription.scheduledPlanEffectiveAt = scheduledFor;
    await subscription.save();
    await this.recordBillingEvent(
      tenantId,
      actorId,
      'billing_plan_change_scheduled',
      {
        subscriptionId: String(subscription._id),
        planCode: subscription.scheduledPlan.planCode,
        effectiveAt: scheduledFor,
      },
    );
    return { success: true, data: this.presentSubscription(subscription) };
  }

  async cancel(
    tenantId: string,
    actorId: string,
    subscriptionId: string,
    atPeriodEnd = true,
  ) {
    await this.assertBillingOwner(tenantId, actorId);
    const subscription = await this.findSubscription(tenantId, subscriptionId);
    if (!OPEN_STATES.includes(subscription.status as any))
      throw new ConflictException('Subscription is not active');
    if (subscription.providerSubscriptionId) {
      // Cashfree cancels the mandate immediately; persist paid-access intent before its webhook.
      if (
        subscription.providerCode === 'cashfree' &&
        atPeriodEnd &&
        subscription.currentPeriodEndsAt &&
        subscription.currentPeriodEndsAt > new Date()
      ) {
        subscription.cancelAtPeriodEnd = true;
        await subscription.save();
      }
      try {
        await this.paymentProvider
          .provider(subscription.providerCode)
          .cancelSubscription(subscription.providerSubscriptionId, atPeriodEnd);
      } catch (error) {
        if (
          subscription.providerCode === 'cashfree' &&
          error instanceof ProviderRequestError &&
          !error.outcomeUnknown
        ) {
          subscription.cancelAtPeriodEnd = false;
          await subscription.save();
        }
        throw error;
      }
    }
    if (
      atPeriodEnd &&
      subscription.currentPeriodEndsAt &&
      subscription.currentPeriodEndsAt > new Date()
    ) {
      subscription.cancelAtPeriodEnd = true;
    } else {
      subscription.status = 'cancelled';
      subscription.isCurrent = false;
      subscription.cancelledAt = new Date();
      subscription.currentPeriodEndsAt = new Date();
      subscription.cancelAtPeriodEnd = false;
    }
    await subscription.save();
    await this.recordBillingEvent(
      tenantId,
      actorId,
      'billing_subscription_cancelled',
      { subscriptionId: String(subscription._id), atPeriodEnd },
    );
    return { success: true, data: this.presentSubscription(subscription) };
  }

  async reactivate(tenantId: string, actorId: string, subscriptionId: string) {
    await this.assertBillingOwner(tenantId, actorId);
    const subscription = await this.findSubscription(tenantId, subscriptionId);
    if (subscription.status !== 'active' || !subscription.cancelAtPeriodEnd)
      throw new ConflictException(
        'Only a subscription scheduled to cancel can be reactivated',
      );
    if (subscription.providerSubscriptionId)
      await this.paymentProvider
        .provider(subscription.providerCode)
        .reactivateSubscription(subscription.providerSubscriptionId);
    subscription.cancelAtPeriodEnd = false;
    subscription.cancelledAt = null;
    await subscription.save();
    await this.recordBillingEvent(
      tenantId,
      actorId,
      'billing_subscription_reactivated',
      { subscriptionId: String(subscription._id) },
    );
    return { success: true, data: this.presentSubscription(subscription) };
  }

  async retryPayment(
    tenantId: string,
    actorId: string,
    subscriptionId: string,
  ) {
    await this.assertBillingOwner(tenantId, actorId);
    const subscription = await this.findSubscription(tenantId, subscriptionId);
    if (
      !['incomplete', 'past_due', 'grace_period', 'suspended'].includes(
        subscription.status,
      )
    )
      throw new ConflictException('There is no payment requiring retry');
    const invoice = await this.invoiceModel
      .findOne({
        tenantId,
        subscriptionId,
        status: { $in: ['open', 'uncollectible'] },
      })
      .sort({ createdAt: -1 })
      .exec();
    if (!invoice) throw new NotFoundException('Open billing invoice not found');
    return this.beginCheckout(
      subscription,
      invoice,
      invoice.totalMinorUnits - invoice.paidMinorUnits,
    );
  }

  async updateBillingContact(
    tenantId: string,
    actorId: string,
    subscriptionId: string,
    contact: BillingContactDto,
  ) {
    await this.assertBillingOwner(tenantId, actorId);
    const subscription = await this.findSubscription(tenantId, subscriptionId);
    if (['cancelled', 'expired'].includes(subscription.status))
      throw new ConflictException(
        'Billing details on a closed subscription cannot be changed',
      );
    subscription.billingContact = this.contact(contact) as any;
    await subscription.save();
    await this.recordBillingEvent(
      tenantId,
      actorId,
      'billing_contact_updated',
      { subscriptionId: String(subscription._id) },
    );
    return { success: true, data: this.presentSubscription(subscription) };
  }

  async requestRefund(
    tenantId: string,
    actorId: string,
    attemptId: string,
    dto: RefundDto,
  ) {
    if (
      ![tenantId, actorId, attemptId].every((id) => Types.ObjectId.isValid(id))
    )
      throw new BadRequestException('Invalid refund context');
    const authorized = await this.platformStaff.exists({
      accountId: actorId,
      active: true,
      role: { $in: ['platform_admin', 'billing_admin'] },
    });
    if (!authorized)
      throw new ForbiddenException(
        'Refunds require approval from platform billing staff',
      );
    const original = await this.attemptModel
      .findOne({
        _id: attemptId,
        tenantId,
        kind: 'payment',
        status: { $in: ['succeeded', 'partially_refunded'] },
      })
      .exec();
    if (!original || !original.providerReference)
      throw new NotFoundException('Settled payment attempt not found');
    const reservation = await tenantWrite(
      this.tenantModel,
      tenantId,
      async () => {
        const existing = await this.attemptModel
          .findOne({ tenantId, idempotencyKey: dto.idempotencyKey })
          .exec();
        if (existing) {
          if (
            existing.kind !== 'refund' ||
            existing.relatedAttemptId?.toString() !== original._id.toString() ||
            existing.amountMinorUnits !== dto.amountMinorUnits
          )
            throw new ConflictException(
              'Idempotency key was already used for a different request',
            );
          return { refund: existing, created: false };
        }
        const refunded = await this.attemptModel.aggregate([
          {
            $match: {
              tenantId: new Types.ObjectId(tenantId),
              kind: 'refund',
              relatedAttemptId: original._id,
              status: { $in: ['pending', 'succeeded'] },
            },
          },
          { $group: { _id: null, total: { $sum: '$amountMinorUnits' } } },
        ]);
        if (
          dto.amountMinorUnits + (refunded[0]?.total || 0) >
          original.amountMinorUnits
        )
          throw new BadRequestException(
            'Refund amount exceeds the remaining refundable balance',
          );
        const refund = await this.attemptModel.create({
          tenantId: original.tenantId,
          subscriptionId: original.subscriptionId,
          invoiceId: original.invoiceId,
          kind: 'refund',
          status: 'pending',
          amountMinorUnits: dto.amountMinorUnits,
          currency: original.currency,
          providerCode: original.providerCode,
          relatedAttemptId: original._id,
          idempotencyKey: dto.idempotencyKey,
        });
        return { refund, created: true };
      },
      true,
    );
    const { refund } = reservation;
    if (!reservation.created)
      return { success: true, data: this.presentAttempt(refund) };
    try {
      const response = await this.paymentProvider
        .provider(original.providerCode)
        .createRefund(
          original.providerReference,
          dto.amountMinorUnits,
          String(refund._id),
          {
            currency: original.currency,
            providerSubscriptionId: original.providerSubscriptionId,
            providerInvoiceId: original.providerInvoiceId,
            providerPaymentId: original.providerPaymentId,
          },
        );
      refund.providerReference = response.reference;
      await refund.save();
    } catch (error) {
      const uncertain =
        !(error instanceof ProviderRequestError) || error.outcomeUnknown;
      // Pending reserves the balance even if the remote response was lost.
      await this.attemptModel
        .updateOne(
          { _id: refund._id, status: 'pending' },
          {
            $set: {
              status: uncertain ? 'pending' : 'failed',
              failureCode: uncertain
                ? 'PAYMENT_RECONCILIATION_REQUIRED'
                : 'REFUND_PROVIDER_REJECTED',
            },
          },
        )
        .exec();
      throw error;
    }
    await this.recordBillingEvent(
      tenantId,
      actorId,
      'billing_refund_requested',
      {
        paymentAttemptId: String(original._id),
        refundAttemptId: String(refund._id),
        amountMinorUnits: dto.amountMinorUnits,
      },
    );
    return { success: true, data: this.presentAttempt(refund) };
  }

  async handleWebhook(
    providerCode: string,
    payload: unknown,
    signature: string,
    rawBody?: Buffer,
    eventId?: string,
    timestamp?: string,
  ) {
    const event = await this.paymentProvider
      .provider(providerCode)
      .verifyWebhook(payload, signature, rawBody, eventId, timestamp);
    event.providerCode = providerCode;
    if (!event.eventId || !event.type)
      throw new BadRequestException('Invalid billing event');
    if (
      ['checkout.completed', 'invoice.paid'].includes(event.type) &&
      !event.providerReference
    )
      throw new BadRequestException('Payment reference is required');
    let record: any;
    let claimed = false;
    try {
      record = await this.webhookModel.create({
        providerCode,
        eventId: event.eventId,
        eventType: event.type,
        status: 'processing',
        processingStartedAt: new Date(),
        normalizedEvent: { ...event },
      });
      claimed = true;
    } catch (error) {
      if ((error as any)?.code !== 11000) throw error;
      const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
      record = await this.webhookModel
        .findOneAndUpdate(
          {
            providerCode,
            eventId: event.eventId,
            $or: [
              { status: 'failed' },
              {
                status: 'processing',
                processingStartedAt: { $lte: staleBefore },
              },
            ],
          },
          {
            $set: {
              status: 'processing',
              processingStartedAt: new Date(),
              failureCode: null,
              normalizedEvent: { ...event },
            },
          },
          { returnDocument: 'after' },
        )
        .exec();
      if (record) claimed = true;
      if (!record)
        record = await this.webhookModel
          .findOne({ providerCode, eventId: event.eventId })
          .exec();
      if (record?.status === 'processed')
        return { success: true, duplicate: true };
      if (!claimed)
        throw new ConflictException(
          'Billing event is still processing. Retry delivery later.',
        );
    }
    try {
      if (event.type !== 'ignored') {
        const sub: any = event.subscriptionId
          ? await this.subscriptionModel
              .findOne({
                _id: event.subscriptionId,
                providerCode: event.providerCode,
              })
              .exec()
          : event.providerSubscriptionId
            ? await this.subscriptionModel
                .findOne({
                  providerCode: event.providerCode,
                  providerSubscriptionId: event.providerSubscriptionId,
                })
                .exec()
            : null;
        const attempt: any =
          !sub && (event.paymentAttemptId || event.providerReference)
            ? await this.attemptModel
                .findOne(
                  event.paymentAttemptId
                    ? { _id: event.paymentAttemptId, providerCode }
                    : {
                        providerCode,
                        providerReference: event.providerReference,
                      },
                )
                .exec()
            : null;
        const tenantId = sub?.tenantId || attempt?.tenantId;
        if (tenantId)
          await tenantWrite(
            this.tenantModel,
            String(tenantId),
            () =>
              this.applyBillingEvent({
                ...event,
                subscriptionId:
                  event.subscriptionId ||
                  String(sub?._id || attempt.subscriptionId),
              }),
            true,
          );
        else if (event.type !== 'invoice.payment_failed')
          throw new NotFoundException('Billing reference is unavailable');
      }
      record.status = 'processed';
      record.processedAt = new Date();
      record.processingStartedAt = null;
      await record.save();
      return { success: true, duplicate: false };
    } catch (error) {
      record.status = 'failed';
      record.processingStartedAt = null;
      record.failureCode =
        (error as any)?.response?.code || 'EVENT_PROCESSING_FAILED';
      await record.save();
      throw error;
    }
  }

  /** Worker entry point for trial conversion, recurring renewals, scheduled changes, and grace-period expiry. */
  async processRenewals(now = new Date()) {
    const due = await this.subscriptionModel
      .find({
        $or: [
          {
            status: { $in: ['trial', 'active'] },
            currentPeriodEndsAt: { $lte: now },
          },
          { status: 'grace_period', gracePeriodEndsAt: { $lte: now } },
        ],
      })
      .limit(500)
      .exec();
    const results = { processed: 0, expired: 0, failed: 0 };
    const incompleteBefore = this.addDays(
      now,
      -Math.max(1, Number(process.env.BILLING_GRACE_DAYS || 7)),
    );
    const staleIncomplete = await this.subscriptionModel
      .find({ status: 'incomplete', createdAt: { $lte: incompleteBefore } })
      .limit(500)
      .exec();
    for (const subscription of staleIncomplete) {
      subscription.status = 'expired';
      subscription.isCurrent = false;
      await subscription.save();
      results.expired++;
      results.processed++;
    }
    for (const subscription of due) {
      try {
        if (subscription.cancelAtPeriodEnd) {
          subscription.status = 'expired';
          subscription.isCurrent = false;
          subscription.cancelAtPeriodEnd = false;
          subscription.cancelledAt = now;
          await subscription.save();
          results.expired++;
          results.processed++;
          continue;
        }
        if (subscription.status === 'grace_period') {
          if (
            subscription.gracePeriodEndsAt &&
            subscription.gracePeriodEndsAt <= now
          ) {
            subscription.status = 'suspended';
            await subscription.save();
            results.expired++;
          }
          results.processed++;
          continue;
        }
        // Razorpay owns the schedule after mandate authorization; the invoice/charge webhooks advance local periods.
        if (subscription.providerSubscriptionId) {
          results.processed++;
          continue;
        }
        const renewalTerms: any =
          subscription.scheduledPlan &&
          subscription.scheduledPlanEffectiveAt &&
          subscription.scheduledPlanEffectiveAt <= now
            ? subscription.scheduledPlan
            : subscription.currentPlan;
        const periodStart = subscription.currentPeriodEndsAt || now;
        subscription.currentPeriodStartsAt = periodStart;
        subscription.currentPeriodEndsAt = this.nextPeriod(
          periodStart,
          renewalTerms.billingInterval,
        );
        if (renewalTerms.priceMinorUnits === 0) {
          this.applyScheduledPlan(subscription, renewalTerms, now);
          subscription.status = 'active';
          await subscription.save();
        } else {
          subscription.status = 'past_due';
          const graceDays = Math.max(
            1,
            Number(process.env.BILLING_GRACE_DAYS || 7),
          );
          subscription.gracePeriodEndsAt = this.addDays(now, graceDays);
          await subscription.save();
          await this.createInvoice(
            subscription,
            renewalTerms.priceMinorUnits,
            now,
            renewalTerms,
          );
          // The owner completes checkout. Background renewal must never create an unrequested mandate.
        }
        results.processed++;
      } catch {
        results.failed++;
      }
    }
    return results;
  }

  async listInvoices(tenantId: string, actorId: string) {
    await this.assertBillingOwner(tenantId, actorId);
    const invoices = await this.invoiceModel
      .find({ tenantId })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()
      .exec();
    return {
      success: true,
      data: invoices.map((invoice: any) => this.presentInvoice(invoice)),
    };
  }

  private assertCurrentAccess(subscription: any) {
    const now = Date.now();
    const future = (value: unknown) => {
      const time = value ? new Date(value as string).getTime() : NaN;
      return Number.isFinite(time) && time > now;
    };
    if (!['trial', 'active', 'grace_period'].includes(subscription.status))
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_REQUIRED',
        message: 'An active subscription is required',
      });
    if (
      subscription.cancelAtPeriodEnd &&
      !future(subscription.currentPeriodEndsAt)
    )
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_EXPIRED',
        message: 'The cancelled subscription period has ended.',
      });
    if (subscription.status === 'trial' && !future(subscription.trialEndsAt))
      throw new ForbiddenException({
        code: 'TRIAL_EXPIRED',
        message: 'The free trial has ended. Complete payment to continue.',
      });
    if (
      subscription.status === 'active' &&
      subscription.currentPlan.priceMinorUnits > 0 &&
      subscription.currentPlan.billingInterval !== 'one_time' &&
      !future(subscription.currentPeriodEndsAt)
    )
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_RENEWAL_REQUIRED',
        message: 'Subscription renewal has not been confirmed.',
      });
    if (
      subscription.status === 'grace_period' &&
      !future(subscription.gracePeriodEndsAt)
    )
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_SUSPENDED',
        message: 'The billing grace period has ended',
      });
  }

  private assertCoreFeature(subscription: any) {
    const key = `${String(subscription.productCode).toLowerCase()}.core`;
    if (
      !(subscription.currentPlan.entitlements || []).some(
        (item: any) =>
          item.key === key && item.type === 'feature' && item.value === true,
      )
    ) {
      throw new ForbiddenException({
        code: 'ENTITLEMENT_NOT_INCLUDED',
        message: 'Workspace access is not included in this plan',
        entitlement: key,
      });
    }
  }

  async assertTenantEntitlement(
    tenantId: string,
    productCode: string,
    key: string,
    usage?: number,
  ) {
    const definition = ENTITLEMENT_DEFINITIONS.find((item) => item.key === key);
    if (!definition) throw new BadRequestException('Unknown entitlement');
    const subscription = await this.subscriptionModel
      .findOne({
        tenantId,
        productCode: productCode.toUpperCase(),
        isCurrent: true,
        status: { $in: ['trial', 'active', 'grace_period'] },
      })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    if (!subscription)
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_REQUIRED',
        message: 'An active product subscription is required',
        productCode: productCode.toUpperCase(),
      });
    if (
      subscription.status === 'grace_period' &&
      subscription.gracePeriodEndsAt &&
      subscription.gracePeriodEndsAt <= new Date()
    )
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_SUSPENDED',
        message: 'The billing grace period has ended',
        productCode: productCode.toUpperCase(),
      });
    this.assertCurrentAccess(subscription);
    this.assertCoreFeature(subscription);
    const entitlement = (subscription.currentPlan.entitlements || []).find(
      (item: any) => item.key === key,
    );
    if (
      !entitlement ||
      (definition.type === 'feature' && entitlement.value !== true)
    ) {
      throw new ForbiddenException({
        code: 'ENTITLEMENT_NOT_INCLUDED',
        message: 'This feature is not included in the current plan',
        entitlement: key,
        productCode: subscription.productCode,
      });
    }
    if (
      definition.type !== 'feature' &&
      typeof usage === 'number' &&
      usage > Number(entitlement.value)
    ) {
      throw new BadRequestException({
        code: 'ENTITLEMENT_LIMIT_EXCEEDED',
        message: 'The plan limit has been reached',
        entitlement: key,
        limit: Number(entitlement.value),
        usage,
      });
    }
    return {
      allowed: true,
      value: entitlement.value,
      subscriptionId: subscription._id.toString(),
      productCode: subscription.productCode,
    };
  }

  async assertTenantFeature(
    tenantId: string,
    productCode: string,
    key: string,
  ) {
    const product = productCode.toUpperCase();
    const hasProductSubscription = await this.subscriptionModel.exists({
      tenantId,
      productCode: product,
    });
    const hasAnyTenantSubscription =
      hasProductSubscription || (await this.hasAnySubscription(tenantId));
    if (!hasAnyTenantSubscription && !requiresSubscription()) {
      return { allowed: true, legacy: true, productCode: product };
    }
    return this.assertTenantEntitlement(tenantId, product, key);
  }

  async assertTenantUsageLimit(
    tenantId: string,
    productCode: string,
    key: string,
    usage: number,
    requested = 1,
  ) {
    const definition = ENTITLEMENT_DEFINITIONS.find((item) => item.key === key);
    if (!definition || definition.type === 'feature')
      throw new BadRequestException(
        'A valid usage or limit entitlement is required',
      );
    const product = productCode.toUpperCase();
    const subscription = await this.subscriptionModel
      .findOne({
        tenantId,
        productCode: product,
        isCurrent: true,
        status: { $in: ['trial', 'active', 'grace_period'] },
      })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    if (!subscription) {
      const hasAny = await this.subscriptionModel.exists({
        tenantId,
        productCode: product,
      });
      const hasAnyTenantSubscription =
        hasAny || (await this.hasAnySubscription(tenantId));
      if (!hasAnyTenantSubscription && !requiresSubscription())
        return { allowed: true, unlimited: true, productCode: product };
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_REQUIRED',
        message:
          'An active product subscription is required to add this resource',
        productCode: product,
        upgradePath: `/companies/${tenantId}/billing?product=${product}`,
      });
    }
    if (
      subscription.status === 'grace_period' &&
      subscription.gracePeriodEndsAt &&
      subscription.gracePeriodEndsAt <= new Date()
    ) {
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_SUSPENDED',
        message: 'The billing grace period has ended',
        productCode: product,
        upgradePath: `/companies/${tenantId}/billing?product=${product}`,
      });
    }
    this.assertCurrentAccess(subscription);
    this.assertCoreFeature(subscription);
    const entitlement = (subscription.currentPlan.entitlements || []).find(
      (item: any) => item.key === key,
    );
    // Plans may omit a particular limit to represent an uncapped allowance.
    if (!entitlement)
      return { allowed: true, unlimited: true, productCode: product };
    const limit = Number(entitlement.value);
    if (usage > limit) {
      throw new HttpException(
        {
          code: 'ENTITLEMENT_LIMIT_EXCEEDED',
          message: `The ${definition.description || key} limit has been reached`,
          entitlement: key,
          limit,
          usage: usage - requested,
          requested,
          attemptedUsage: usage,
          productCode: product,
          upgradePath: `/companies/${tenantId}/billing?product=${product}`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return { allowed: true, value: entitlement.value, productCode: product };
  }

  async consumeTenantApiCall(tenantId: string, productCode: string) {
    const product = productCode.toUpperCase();
    const subscription = await this.subscriptionModel
      .findOne({
        tenantId,
        productCode: product,
        isCurrent: true,
        status: { $in: ['trial', 'active', 'grace_period'] },
      })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    if (!subscription) {
      const hasAnyProduct = await this.subscriptionModel.exists({
        tenantId,
        productCode: product,
      });
      const hasAnyTenant =
        hasAnyProduct || (await this.hasAnySubscription(tenantId));
      if (!hasAnyTenant && !requiresSubscription())
        return { allowed: true, unlimited: true };
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_REQUIRED',
        message: 'An active product subscription is required',
        productCode: product,
        upgradePath: `/companies/${tenantId}/billing?product=${product}`,
      });
    }
    this.assertCurrentAccess(subscription);
    this.assertCoreFeature(subscription);
    const entitlement = (subscription.currentPlan.entitlements || []).find(
      (item: any) => item.key === 'api_calls_per_month',
    );
    if (!entitlement) return { allowed: true, unlimited: true };
    const now = new Date();
    const periodStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const limit = Number(entitlement.value);
    const filter: any = {
      tenantId: new Types.ObjectId(tenantId),
      productCode: product,
      key: 'api_calls_per_month',
      periodStart,
      value: { $lt: limit },
    };
    let counter: any = null;
    if (limit > 0) {
      try {
        counter = await this.usageCounterModel
          .findOneAndUpdate(
            filter,
            {
              $inc: { value: 1 },
              $setOnInsert: {
                tenantId: new Types.ObjectId(tenantId),
                productCode: product,
                key: 'api_calls_per_month',
                periodStart,
              },
            },
            {
              upsert: true,
              returnDocument: 'after',
              setDefaultsOnInsert: true,
            },
          )
          .lean()
          .exec();
      } catch (error) {
        if ((error as any)?.code !== 11000) throw error;
        counter = await this.usageCounterModel
          .findOneAndUpdate(
            filter,
            { $inc: { value: 1 } },
            { returnDocument: 'after' },
          )
          .lean()
          .exec();
      }
    }
    if (!counter) {
      const current = await this.usageCounterModel
        .findOne({
          tenantId,
          productCode: product,
          key: 'api_calls_per_month',
          periodStart,
        })
        .lean()
        .exec();
      throw new HttpException(
        {
          code: 'ENTITLEMENT_LIMIT_EXCEEDED',
          message: 'The monthly API request allowance has been reached',
          entitlement: 'api_calls_per_month',
          limit,
          usage: current?.value || 0,
          requested: 1,
          attemptedUsage: (current?.value || 0) + 1,
          productCode: product,
          upgradePath: `/companies/${tenantId}/billing?product=${product}`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return { allowed: true, usage: counter.value, limit };
  }

  async getReservedSeatCount(tenantId: string) {
    const [activeMembers, invites] = await Promise.all([
      this.membershipModel.countDocuments({ tenantId, status: 'active' }),
      this.invitationModel
        .find({ tenantId, status: 'pending', expiresAt: { $gt: new Date() } })
        .select('email')
        .lean()
        .exec(),
    ]);
    const uniqueEmails = [
      ...new Set(
        invites.map((invite: any) => String(invite.email).toLowerCase()),
      ),
    ];
    return activeMembers + uniqueEmails.length;
  }

  hasAnySubscription(tenantId: string) {
    return this.subscriptionModel.exists({
      tenantId: new Types.ObjectId(tenantId),
    });
  }

  private async beginCheckout(
    subscription: any,
    invoice: any,
    amountMinorUnits: number,
  ) {
    const idempotencyKey = `checkout:${subscription._id}:${invoice._id}`;
    const existing: any = await this.attemptModel
      .findOne({ tenantId: subscription.tenantId, idempotencyKey })
      .select('+checkoutData')
      .exec();
    const result = (attempt: any, checkout: any) => ({
      success: true,
      data: {
        subscription: this.presentSubscription(subscription),
        invoice: this.presentInvoice(invoice),
        paymentAttempt: this.presentAttempt(attempt),
        checkoutUrl: checkout.checkoutUrl,
        cashfreeSessionId: checkout.cashfreeSessionId,
        checkoutType: checkout.checkoutType,
        environment: checkout.environment,
      },
    });
    if (
      existing?.checkoutData &&
      !['succeeded', 'refunded', 'partially_refunded'].includes(existing.status)
    )
      return result(existing, existing.checkoutData);
    if (existing && existing.failureCode !== 'PAYMENT_PROVIDER_REJECTED')
      throw new ConflictException(
        'Checkout is already processing or needs reconciliation. Do not create another payment.',
      );
    if (subscription.providerSubscriptionId)
      throw new ConflictException(
        'This subscription is collected by its existing mandate. Resolve or retry the payment with its original gateway.',
      );
    const frontend = (
      process.env.FRONTEND_URL || 'http://localhost:3000'
    ).replace(/\/$/, '');
    const input: CheckoutRequest = {
      subscriptionId: String(subscription._id),
      tenantId: String(subscription.tenantId),
      productCode: subscription.productCode,
      amountMinorUnits,
      currency: invoice.currency,
      invoiceId: String(invoice._id),
      paymentAttemptId: '',
      successUrl: `${frontend}/companies/${subscription.tenantId}/billing?checkout=returned`,
      cancelUrl: `${frontend}/companies/${subscription.tenantId}/billing?checkout=cancelled`,
      billingInterval: subscription.currentPlan.billingInterval,
      planName: subscription.currentPlan.planName,
      billingContact: subscription.billingContact,
      trialEndsAt: subscription.trialEndsAt,
    };
    const provider = await this.paymentProvider.select(input);
    // Do all local validation before claiming the external operation.
    if (provider.code === 'razorpay' && input.billingInterval !== 'one_time')
      input.providerPlanId =
        subscription.currentPlan.providerPlanId ||
        (await this.catalogService.getRazorpayPlanId(
          String(subscription.currentPlan.planId),
          amountMinorUnits,
        ));
    let attempt: any;
    if (existing) {
      attempt = await this.attemptModel
        .findOneAndUpdate(
          {
            _id: existing._id,
            status: 'failed',
            failureCode: 'PAYMENT_PROVIDER_REJECTED',
          },
          {
            $set: { status: 'pending', providerCode: provider.code },
            $unset: { failureCode: 1, failureMessage: 1 },
          },
          { returnDocument: 'after' },
        )
        .exec();
      if (!attempt)
        throw new ConflictException('Checkout is already processing');
    } else {
      try {
        attempt = await this.attemptModel.create({
          tenantId: subscription.tenantId,
          subscriptionId: subscription._id,
          invoiceId: invoice._id,
          status: 'pending',
          amountMinorUnits,
          currency: invoice.currency,
          providerCode: provider.code,
          idempotencyKey,
        });
      } catch (error) {
        if ((error as any)?.code === 11000)
          throw new ConflictException('Checkout is already processing');
        throw error;
      }
    }
    input.paymentAttemptId = String(attempt._id);
    subscription.providerCode = provider.code;
    // Stable merchant ID allows Cashfree webhooks to resolve even if they precede the HTTP response.
    if (provider.code === 'cashfree' && input.billingInterval !== 'one_time')
      subscription.providerSubscriptionId = `crm_${attempt._id}`;
    await subscription.save();
    invoice.providerCode = provider.code;
    await invoice.save();
    try {
      const checkout = await this.paymentProvider.createCheckout(
        provider,
        input,
      );
      attempt.checkoutData = checkout;
      attempt.providerReference = checkout.sessionId;
      attempt.providerCustomerId = checkout.providerCustomerId;
      attempt.providerSubscriptionId = checkout.providerSubscriptionId;
      if (provider.code === 'cashfree' && input.billingInterval === 'one_time')
        attempt.providerInvoiceId = checkout.sessionId;
      await this.attemptModel
        .updateOne(
          {
            _id: attempt._id,
            status: { $nin: ['succeeded', 'refunded', 'partially_refunded'] },
          },
          {
            $set: {
              checkoutData: checkout,
              providerReference: checkout.sessionId,
              providerCustomerId: checkout.providerCustomerId,
              providerSubscriptionId: checkout.providerSubscriptionId,
              providerInvoiceId: attempt.providerInvoiceId,
            },
          },
        )
        .exec();
      if (checkout.providerCustomerId)
        subscription.providerCustomerId = checkout.providerCustomerId;
      if (checkout.providerSubscriptionId)
        subscription.providerSubscriptionId = checkout.providerSubscriptionId;
      if (checkout.providerPlanId && provider.code === 'razorpay') {
        subscription.providerPlanId = checkout.providerPlanId;
        subscription.currentPlan.providerPlanId = checkout.providerPlanId;
        await this.catalogService.saveRazorpayPlanId(
          String(subscription.currentPlan.planId),
          checkout.providerPlanId,
          amountMinorUnits,
        );
      }
      await subscription.save();
      return result(attempt, checkout);
    } catch (error) {
      const knownRejected =
        error instanceof ProviderRequestError && !error.outcomeUnknown;
      attempt.status = knownRejected ? 'failed' : 'pending';
      attempt.failureCode = knownRejected
        ? 'PAYMENT_PROVIDER_REJECTED'
        : 'PAYMENT_RECONCILIATION_REQUIRED';
      attempt.failureMessage = knownRejected
        ? 'Provider rejected checkout. Check billing details before retrying.'
        : 'Outcome needs reconciliation with the original provider before retrying.';
      await this.attemptModel
        .updateOne(
          {
            _id: attempt._id,
            status: { $nin: ['succeeded', 'refunded', 'partially_refunded'] },
          },
          {
            $set: {
              status: attempt.status,
              failureCode: attempt.failureCode,
              failureMessage: attempt.failureMessage,
            },
          },
        )
        .exec();
      if (knownRejected && provider.code === 'cashfree') {
        subscription.providerSubscriptionId = undefined;
        await subscription.save();
      }
      throw error;
    }
  }

  private async applyBillingEvent(event: NormalizedBillingEvent) {
    if (
      ['checkout.completed', 'invoice.paid'].includes(event.type) &&
      event.providerReference
    ) {
      const settled = await this.attemptModel.exists({
        providerCode: event.providerCode,
        providerReference: event.providerReference,
        kind: 'payment',
        status: { $in: ['succeeded', 'refunded', 'partially_refunded'] },
      });
      if (settled) return; // Different event IDs may describe the same settled charge.
    }
    const subscription = event.subscriptionId
      ? await this.subscriptionModel
          .findOne({
            _id: event.subscriptionId,
            providerCode: event.providerCode,
          })
          .exec()
      : event.providerSubscriptionId
        ? await this.subscriptionModel
            .findOne({
              providerCode: event.providerCode,
              providerSubscriptionId: event.providerSubscriptionId,
            })
            .exec()
        : null;
    if (
      subscription?.providerSubscriptionId &&
      event.providerSubscriptionId &&
      subscription.providerSubscriptionId !== event.providerSubscriptionId
    )
      throw new BadRequestException(
        'Provider subscription does not match billing record',
      );
    if (
      subscription &&
      event.occurredAt &&
      event.occurredAt < subscription.lastProviderEventAt &&
      ![
        'checkout.completed',
        'invoice.paid',
        'refund.completed',
        'refund.failed',
      ].includes(event.type)
    )
      return;
    const periodStart = event.periodStartsAt
      ? new Date(event.periodStartsAt * 1000)
      : subscription?.currentPeriodEndsAt;
    const periodEnd = event.periodEndsAt
      ? new Date(event.periodEndsAt * 1000)
      : event.providerCode === 'cashfree' &&
          event.periodStartsAt &&
          subscription
        ? this.nextPeriod(
            new Date(event.periodStartsAt * 1000),
            subscription.currentPlan.billingInterval,
          )
        : undefined;
    let invoice = event.invoiceId
      ? await this.invoiceModel.findById(event.invoiceId).exec()
      : null;
    if (!invoice && event.providerInvoiceId)
      invoice = await this.invoiceModel
        .findOne({
          providerCode: event.providerCode,
          providerInvoiceId: event.providerInvoiceId,
        })
        .exec();
    if (!invoice && subscription && event.type === 'invoice.payment_failed')
      invoice = await this.invoiceModel
        .findOne({
          subscriptionId: subscription._id,
          status: { $in: ['open', 'uncollectible'] },
        })
        .sort({ createdAt: -1 })
        .exec();
    if (
      !invoice &&
      subscription &&
      ['checkout.completed', 'invoice.paid'].includes(event.type) &&
      event.providerInvoiceId
    ) {
      invoice = await this.invoiceModel
        .findOne({
          subscriptionId: subscription._id,
          status: { $in: ['open', 'uncollectible'] },
        })
        .sort({ createdAt: -1 })
        .exec();
      if (invoice) {
        invoice.providerInvoiceId = event.providerInvoiceId;
        await invoice.save();
      } else if (event.amountMinorUnits && event.currency) {
        const invoiceTerms =
          subscription.scheduledPlan &&
          subscription.scheduledPlanEffectiveAt &&
          periodStart &&
          subscription.scheduledPlanEffectiveAt <= periodStart
            ? subscription.scheduledPlan
            : subscription.currentPlan;
        // Expected amount comes from the purchased terms, never from the webhook amount.
        const subtotal = invoiceTerms.priceMinorUnits;
        invoice = await this.createInvoice(
          {
            ...subscription.toObject(),
            currentPeriodStartsAt: periodStart,
            currentPeriodEndsAt:
              periodEnd ||
              this.nextPeriod(
                periodStart || new Date(),
                subscription.currentPlan.billingInterval,
              ),
          },
          subtotal,
          new Date(),
          invoiceTerms,
        );
        invoice.providerInvoiceId = event.providerInvoiceId;
        invoice.providerCode = event.providerCode;
        await invoice.save();
      }
    }
    let attempt = event.paymentAttemptId
      ? await this.attemptModel
          .findOne({
            _id: event.paymentAttemptId,
            providerCode: event.providerCode,
          })
          .exec()
      : null;
    if (
      (!attempt ||
        (['checkout.completed', 'invoice.paid'].includes(event.type) &&
          attempt.status === 'succeeded' &&
          event.providerInvoiceId)) &&
      event.providerReference
    ) {
      attempt = await this.attemptModel
        .findOne({
          providerCode: event.providerCode,
          providerReference: event.providerReference,
        })
        .exec();
    }
    if (!attempt && subscription && event.type === 'invoice.payment_failed')
      attempt = await this.attemptModel
        .findOne({
          subscriptionId: subscription._id,
          invoiceId: invoice?._id,
          status: 'pending',
        })
        .sort({ createdAt: -1 })
        .exec();
    if (
      !attempt &&
      subscription &&
      invoice &&
      ['checkout.completed', 'invoice.paid'].includes(event.type)
    ) {
      attempt = await this.attemptModel.create({
        tenantId: subscription.tenantId,
        subscriptionId: subscription._id,
        invoiceId: invoice._id,
        status: 'pending',
        amountMinorUnits: event.amountMinorUnits || invoice.totalMinorUnits,
        currency: event.currency || invoice.currency,
        providerCode: event.providerCode,
        providerInvoiceId: event.providerInvoiceId,
        providerSubscriptionId: event.providerSubscriptionId,
      });
    }
    if (invoice?.providerCode && invoice.providerCode !== event.providerCode)
      throw new BadRequestException('Payment provider does not match invoice');
    if (event.type === 'checkout.completed' || event.type === 'invoice.paid') {
      if (!subscription || !invoice || !attempt)
        throw new NotFoundException('Billing event references were not found');
      if (attempt.status === 'succeeded' && invoice.status === 'paid') return;
      if (
        !Number.isSafeInteger(event.amountMinorUnits) ||
        event.amountMinorUnits !== invoice.totalMinorUnits ||
        event.currency?.toUpperCase() !== invoice.currency
      )
        throw new BadRequestException(
          'Payment amount or currency does not match the invoice',
        );
      if (
        invoice.subscriptionId.toString() !== subscription._id.toString() ||
        attempt.subscriptionId.toString() !== subscription._id.toString() ||
        attempt.invoiceId?.toString() !== invoice._id.toString() ||
        attempt.tenantId.toString() !== subscription.tenantId.toString()
      )
        throw new BadRequestException('Billing event references do not match');
      attempt.status = 'succeeded';
      attempt.settledAt = new Date();
      if (event.providerReference)
        attempt.providerReference = event.providerReference;
      await attempt.save();
      attempt.providerPaymentId = event.providerPaymentId;
      attempt.providerInvoiceId = event.providerInvoiceId;
      attempt.providerSubscriptionId = event.providerSubscriptionId;
      attempt.providerCustomerId = event.providerCustomerId;
      await attempt.save();
      if (event.providerCode === 'cashfree' && periodStart && periodEnd) {
        invoice.billingPeriodStartsAt = periodStart;
        invoice.billingPeriodEndsAt = periodEnd;
      }
      invoice.status = 'paid';
      invoice.paidMinorUnits = invoice.totalMinorUnits;
      invoice.paidAt = new Date();
      await invoice.save();
      if (
        !['cancelled', 'expired'].includes(subscription.status) &&
        subscription.scheduledPlan &&
        subscription.scheduledPlanEffectiveAt &&
        periodStart &&
        subscription.scheduledPlanEffectiveAt <= periodStart
      ) {
        this.applyScheduledPlan(
          subscription,
          subscription.scheduledPlan,
          new Date(),
        );
      }
      const currentEvent =
        !event.occurredAt ||
        event.occurredAt >= (subscription.lastProviderEventAt || 0);
      if (
        currentEvent &&
        !['cancelled', 'expired', 'suspended'].includes(subscription.status)
      )
        subscription.status = 'active';
      if (currentEvent) subscription.gracePeriodEndsAt = null;
      if (
        periodEnd &&
        (!subscription.currentPeriodEndsAt ||
          periodEnd >= subscription.currentPeriodEndsAt)
      ) {
        subscription.currentPeriodStartsAt = periodStart;
        subscription.currentPeriodEndsAt = periodEnd;
      } else if (
        !subscription.providerSubscriptionId &&
        (!subscription.currentPeriodEndsAt ||
          subscription.currentPeriodEndsAt <= new Date())
      ) {
        subscription.currentPeriodStartsAt = new Date();
        subscription.currentPeriodEndsAt = this.nextPeriod(
          new Date(),
          subscription.currentPlan.billingInterval,
        );
      }
      await subscription.save();
    } else if (event.type === 'subscription.activated') {
      if (!subscription) throw new NotFoundException('Subscription not found');
      subscription.providerCode = event.providerCode;
      subscription.providerSubscriptionId =
        event.providerSubscriptionId || subscription.providerSubscriptionId;
      subscription.providerCustomerId =
        event.providerCustomerId || subscription.providerCustomerId;
      // Mandate activation is not evidence that this invoice has been paid.
      if (
        subscription.status === 'incomplete' &&
        subscription.trialEndsAt &&
        subscription.trialEndsAt > new Date()
      )
        subscription.status = 'trial';
      await subscription.save();
    } else if (event.type === 'invoice.payment_failed') {
      if (!subscription) throw new NotFoundException('Subscription not found');
      if (invoice?.status === 'paid' || attempt?.status === 'succeeded') return;
      if (attempt) {
        attempt.status = 'failed';
        attempt.failureCode = 'PAYMENT_FAILED';
        await attempt.save();
      }
      if (invoice) {
        invoice.status = 'uncollectible';
        await invoice.save();
      }
      const days = Math.max(1, Number(process.env.BILLING_GRACE_DAYS || 7));
      if (!['cancelled', 'expired'].includes(subscription.status)) {
        if (subscription.status !== 'suspended')
          subscription.status = 'grace_period';
        subscription.gracePeriodEndsAt ||= this.addDays(new Date(), days);
        await subscription.save();
      }
    } else if (event.type === 'refund.completed') {
      if (!attempt || attempt.kind !== 'refund' || !attempt.relatedAttemptId)
        throw new NotFoundException('Refund attempt not found');
      attempt.status = 'succeeded';
      attempt.settledAt = new Date();
      await attempt.save();
      const original = await this.attemptModel
        .findById(attempt.relatedAttemptId)
        .exec();
      if (original) {
        const refunds = await this.attemptModel.aggregate([
          {
            $match: {
              relatedAttemptId: original._id,
              kind: 'refund',
              status: 'succeeded',
            },
          },
          { $group: { _id: null, total: { $sum: '$amountMinorUnits' } } },
        ]);
        original.status =
          (refunds[0]?.total || 0) >= original.amountMinorUnits
            ? 'refunded'
            : 'partially_refunded';
        await original.save();
      }
    } else if (event.type === 'refund.failed') {
      if (!attempt || attempt.kind !== 'refund')
        throw new NotFoundException('Refund attempt not found');
      if (attempt.status === 'succeeded') return;
      attempt.status = 'failed';
      attempt.failureCode = 'REFUND_FAILED';
      await attempt.save();
    } else if (
      event.type === 'subscription.completed' ||
      event.type === 'subscription.paused'
    ) {
      if (!subscription) throw new NotFoundException('Subscription not found');
      subscription.status =
        event.type === 'subscription.completed' ? 'expired' : 'suspended';
      if (event.type === 'subscription.completed')
        subscription.isCurrent = false;
      await subscription.save();
    } else if (event.type === 'subscription.cancelled') {
      if (!subscription) throw new NotFoundException('Subscription not found');
      if (
        event.providerCode === 'cashfree' &&
        subscription.cancelAtPeriodEnd &&
        subscription.currentPeriodEndsAt &&
        subscription.currentPeriodEndsAt > new Date()
      ) {
        subscription.cancelledAt = new Date();
        await subscription.save();
      } else {
        subscription.status = 'cancelled';
        subscription.isCurrent = false;
        subscription.cancelledAt = new Date();
        subscription.cancelAtPeriodEnd = false;
        await subscription.save();
      }
    } else {
      throw new BadRequestException('Unsupported billing event type');
    }
    if (subscription && event.occurredAt) {
      subscription.lastProviderEventAt = Math.max(
        subscription.lastProviderEventAt || 0,
        event.occurredAt,
      );
      await subscription.save();
    }
  }

  private async createInvoice(
    subscription: any,
    total: number,
    now: Date,
    terms: any = subscription.currentPlan,
  ) {
    const prefix = `SAAS-${now.toISOString().slice(0, 10).replace(/-/g, '')}`;
    const periodStart = subscription.currentPeriodStartsAt || now;
    const periodEnd =
      subscription.currentPeriodEndsAt ||
      this.nextPeriod(periodStart, terms.billingInterval) ||
      periodStart;
    const tax = Math.round((total * (terms.taxRateBps || 0)) / 10000);
    return this.invoiceModel.create({
      tenantId: subscription.tenantId,
      subscriptionId: subscription._id,
      invoiceNumber: `${prefix}-${new Types.ObjectId().toString().slice(-8).toUpperCase()}`,
      status: 'open',
      currency: terms.currency,
      subtotalMinorUnits: total,
      taxMinorUnits: tax,
      totalMinorUnits: total + tax,
      paidMinorUnits: 0,
      taxRateCode: terms.taxRateCode,
      taxJurisdiction: terms.taxJurisdiction,
      billingContactSnapshot:
        subscription.billingContact.toObject?.() || subscription.billingContact,
      lineItems: [
        {
          planName: terms.planName,
          planVersion: terms.planVersion,
          amountMinorUnits: total,
        },
      ],
      issuedAt: now,
      dueAt: this.addDays(now, 7),
      billingPeriodStartsAt: periodStart,
      billingPeriodEndsAt: periodEnd,
    });
  }

  private async assertBillingOwner(tenantId: string, actorId: string) {
    if (!Types.ObjectId.isValid(tenantId) || !Types.ObjectId.isValid(actorId))
      throw new BadRequestException('Invalid company context');
    const tenant = await this.tenantModel
      .findOne({ _id: tenantId, status: 'active' })
      .select('ownerAccountId')
      .lean()
      .exec();
    if (!tenant) throw new NotFoundException('Company not found');
    if (tenant.ownerAccountId.toString() === actorId) return tenant;
    const membership = await this.membershipModel
      .findOne({
        tenantId,
        accountId: actorId,
        status: 'active',
        isOwner: true,
      })
      .lean()
      .exec();
    if (!membership)
      throw new ForbiddenException('Only a company owner can manage billing');
    return tenant;
  }

  private async recordBillingEvent(
    tenantId: string,
    actorId: string,
    action: string,
    details: Record<string, unknown>,
  ) {
    await this.tenantEventModel.create({
      tenantId: new Types.ObjectId(tenantId),
      accountId: new Types.ObjectId(actorId),
      action,
      details,
    });
  }

  private async findSubscription(tenantId: string, subscriptionId: string) {
    if (!Types.ObjectId.isValid(subscriptionId))
      throw new BadRequestException('Invalid subscription ID');
    const subscription = await this.subscriptionModel
      .findOne({ _id: subscriptionId, tenantId })
      .exec();
    if (!subscription) throw new NotFoundException('Subscription not found');
    return subscription;
  }

  private toTerms(plan: any): any {
    const taxRateBps = Number(process.env.BILLING_TAX_RATE_BPS || 0);
    if (
      !Number.isSafeInteger(taxRateBps) ||
      taxRateBps < 0 ||
      taxRateBps > 10000
    )
      throw new BadRequestException(
        'BILLING_TAX_RATE_BPS must be an integer from 0 to 10000',
      );
    return {
      planId: plan._id,
      planCode: plan.code,
      planName: plan.name,
      planVersion: plan.version,
      eligibleBusinessTypes: [...(plan.eligibleBusinessTypes || [])],
      billingInterval: plan.billingInterval,
      currency: plan.currency,
      priceMinorUnits: plan.priceMinorUnits,
      taxRateBps,
      taxRateCode: process.env.BILLING_TAX_RATE_CODE,
      taxJurisdiction: process.env.BILLING_TAX_JURISDICTION,
      entitlements: plan.entitlements || [],
    };
  }
  private applyScheduledPlan(subscription: any, terms: any, effectiveAt: Date) {
    if (!subscription.scheduledPlan) return;
    subscription.planHistory.push({
      planId: terms.planId,
      terms,
      effectiveAt,
      reason: 'scheduled_change',
    });
    subscription.currentPlan = terms;
    subscription.scheduledPlan = null;
    subscription.scheduledPlanEffectiveAt = null;
  }
  private contact(value: BillingContactDto) {
    return {
      name: value.name.trim(),
      email: value.email.trim().toLowerCase(),
      phone: value.phone?.trim(),
      address: { ...(value.address || {}) },
      taxId: value.taxId?.trim(),
    };
  }
  private addDays(date: Date, days: number) {
    const result = new Date(date);
    result.setUTCDate(result.getUTCDate() + days);
    return result;
  }
  private nextPeriod(date: Date, interval: string): Date | null {
    if (interval === 'one_time') return null;
    const result = new Date(date);
    const day = result.getUTCDate();
    result.setUTCDate(1);
    if (interval === 'yearly')
      result.setUTCFullYear(result.getUTCFullYear() + 1);
    else result.setUTCMonth(result.getUTCMonth() + 1);
    const lastDay = new Date(
      Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
    ).getUTCDate();
    result.setUTCDate(Math.min(day, lastDay));
    return result;
  }
  private presentSubscription(item: any) {
    return {
      id: item._id?.toString?.() || item._id,
      tenantId: item.tenantId?.toString?.() || item.tenantId,
      productCode: item.productCode,
      providerCode: item.providerCode,
      currentPlan: item.currentPlan,
      planHistory: item.planHistory || [],
      status: item.status,
      billingContact: item.billingContact,
      trialEndsAt: item.trialEndsAt,
      currentPeriodStartsAt: item.currentPeriodStartsAt,
      currentPeriodEndsAt: item.currentPeriodEndsAt,
      cancelAtPeriodEnd: item.cancelAtPeriodEnd,
      cancelledAt: item.cancelledAt,
      gracePeriodEndsAt: item.gracePeriodEndsAt,
      planChangePending: item.planChangePending === true,
      scheduledPlan: item.scheduledPlan,
      scheduledPlanEffectiveAt: item.scheduledPlanEffectiveAt,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
  }
  private presentInvoice(item: any) {
    return {
      id: item._id?.toString?.() || item._id,
      invoiceNumber: item.invoiceNumber,
      status: item.status,
      currency: item.currency,
      subtotalMinorUnits: item.subtotalMinorUnits,
      taxMinorUnits: item.taxMinorUnits,
      totalMinorUnits: item.totalMinorUnits,
      paidMinorUnits: item.paidMinorUnits,
      dueAt: item.dueAt,
      issuedAt: item.issuedAt,
      paidAt: item.paidAt,
      billingContactSnapshot: item.billingContactSnapshot,
      lineItems: item.lineItems,
    };
  }
  private presentAttempt(item: any) {
    return {
      id: item._id?.toString?.() || item._id,
      invoiceId: item.invoiceId?.toString?.() || item.invoiceId,
      kind: item.kind,
      status: item.status,
      amountMinorUnits: item.amountMinorUnits,
      currency: item.currency,
      providerCode: item.providerCode,
      failureCode: item.failureCode,
      failureMessage: item.failureMessage,
      settledAt: item.settledAt,
      createdAt: item.createdAt,
    };
  }
}
