import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { RefundDto } from '../subscriptions/dto/refund.dto';
import { RateLimit } from '../common/security/rate-limit.decorator';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
import {
  PaymentGatewaysService,
  UpdatePaymentGatewaysDto,
} from '../subscriptions/payment-gateways.service';
import { AccountSecurityEvent } from '../identity/schemas/security-event.schema';
import { SecurityAuditService } from '../common/security/security-audit.service';
import {
  TenantStatusDto,
  ProductStatusDto,
  ActiveStatusDto,
  SupportSessionDto,
  EmulateTenantDto,
  PlatformStaffDto,
} from '../common/security/action-dtos';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SkipTenantContext } from '../common/tenancy/skip-tenant-context.decorator';
import { Account } from '../identity/schemas/account.schema';
import { IdentityService } from '../identity/identity.service';
import { CatalogService } from '../catalog/catalog.service';
import { CreatePlanDto } from '../catalog/dto/create-plan.dto';
import { Plan } from '../catalog/schemas/plan.schema';
import { Product } from '../catalog/schemas/product.schema';
import { Tenant } from '../tenants/schemas/tenant.schema';
import { Membership } from '../memberships/schemas/membership.schema';
import { TenantSubscription } from '../subscriptions/schemas/tenant-subscription.schema';
import {
  PlatformAuditLog,
  PlatformStaff,
  PlatformSupportSession,
} from './schemas/platform.schema';
import {
  PlatformAdminGuard,
  PlatformBillingGuard,
  PlatformGuard,
} from './platform.guard';

@Controller('platform')
@SkipTenantContext()
@UseGuards(JwtAuthGuard, PlatformGuard)
export class PlatformController {
  constructor(
    private readonly gateways: PaymentGatewaysService,
    private readonly billing: SubscriptionsService,
    @InjectModel(AccountSecurityEvent.name)
    private readonly securityEvents: Model<AccountSecurityEvent>,
    private readonly securityAudit: SecurityAuditService,
    @InjectModel(PlatformStaff.name)
    private readonly staff: Model<PlatformStaff>,
    @InjectModel(PlatformAuditLog.name)
    private readonly audit: Model<PlatformAuditLog>,
    @InjectModel(PlatformSupportSession.name)
    private readonly support: Model<PlatformSupportSession>,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(Plan.name) private readonly plans: Model<Plan>,
    @InjectModel(Product.name) private readonly products: Model<Product>,
    @InjectModel(TenantSubscription.name)
    private readonly subscriptions: Model<TenantSubscription>,
    @InjectModel(Account.name) private readonly accounts: Model<Account>,
    @InjectModel(Membership.name)
    private readonly memberships: Model<Membership>,
    private readonly identity: IdentityService,
    private readonly catalog: CatalogService,
    private readonly jwt: JwtService,
  ) {}

  private actor(req: any) {
    return String(req.user.accountId);
  }
  private async record(
    req: any,
    action: string,
    resourceType: string,
    resourceId: string,
    before?: any,
    after?: any,
    metadata?: any,
  ) {
    await this.audit.create({
      actorAccountId: new Types.ObjectId(this.actor(req)),
      action,
      resourceType,
      resourceId,
      before,
      after,
      metadata,
      ip: req.ip,
      userAgent: req.headers?.['user-agent'],
    });
  }
  private async admin(req: any) {
    const actor = await this.staff
      .findOne({ accountId: this.actor(req), active: true })
      .lean()
      .exec();
    if (actor?.role !== 'platform_admin')
      throw new ForbiddenException('Platform administrator access required');
  }
  private async protectLastPlatformAdmin(accountId: string) {
    const target = await this.staff
      .findOne({ accountId, active: true, role: 'platform_admin' })
      .lean()
      .exec();
    if (!target) return;
    const activeAdmins = await this.staff.countDocuments({
      active: true,
      role: 'platform_admin',
    });
    if (activeAdmins <= 1)
      throw new HttpException(
        'The final active platform administrator cannot be disabled or downgraded',
        HttpStatus.CONFLICT,
      );
  }
  private supportRole(req: any) {
    if (!['platform_admin', 'support_agent'].includes(req.platformStaff?.role))
      throw new ForbiddenException('Platform support access required');
  }
  private safeTenant(tenant: any) {
    return {
      id: String(tenant._id),
      name: tenant.name,
      slug: tenant.slug,
      status: tenant.status,
      region: tenant.region,
      ownerAccountId: String(tenant.ownerAccountId),
      createdAt: tenant.createdAt,
      updatedAt: tenant.updatedAt,
    };
  }

  @Post('tenants/:tenantId/payments/:attemptId/refund')
  @UseGuards(PlatformBillingGuard, RateLimitGuard)
  @RateLimit(10, 60 * 60 * 1000)
  async refundPayment(
    @Param('tenantId') tenantId: string,
    @Param('attemptId') attemptId: string,
    @Body() dto: RefundDto,
    @Req() req: any,
  ) {
    const result = await this.billing.requestRefund(
      tenantId,
      this.actor(req),
      attemptId,
      dto,
    );
    await this.record(
      req,
      'billing.refund_requested',
      'payment',
      attemptId,
      undefined,
      { tenantId, amountMinorUnits: dto.amountMinorUnits },
    );
    return result;
  }

  @Get('payment-gateways')
  @UseGuards(PlatformAdminGuard)
  async paymentGateways() {
    return { success: true, data: await this.gateways.overview() };
  }

  @Post('payment-gateways')
  @UseGuards(PlatformAdminGuard)
  async updatePaymentGateways(
    @Body() dto: UpdatePaymentGatewaysDto,
    @Req() req: any,
  ) {
    const before = await this.gateways.configuration();
    const result = await this.gateways.update(dto);
    await this.record(
      req,
      'payment_gateways.updated',
      'billing',
      'gateways',
      {
        primary: before.primary,
        fallback: before.fallback,
        failureThreshold: before.failureThreshold,
        cooldownSeconds: before.cooldownSeconds,
      },
      dto,
    );
    return { success: true, data: result };
  }

  @Get('security/requests')
  @UseGuards(PlatformAdminGuard)
  securityRequests(@Query('page') page = '1', @Query('limit') limit = '50') {
    return this.securityAudit.list(
      Math.max(1, Number(page) || 1),
      Math.min(100, Math.max(1, Number(limit) || 50)),
    );
  }

  @Get('security/authentication')
  @UseGuards(PlatformAdminGuard)
  async authenticationEvents(
    @Query('page') page = '1',
    @Query('limit') limit = '50',
  ) {
    const take = Math.min(100, Math.max(1, Number(limit) || 50));
    const current = Math.max(1, Number(page) || 1);
    const [items, total] = await Promise.all([
      this.securityEvents
        .find()
        .sort({ createdAt: -1 })
        .skip((current - 1) * take)
        .limit(take)
        .lean()
        .exec(),
      this.securityEvents.countDocuments(),
    ]);
    return {
      success: true,
      data: { items, total, page: current, limit: take },
    };
  }

  @Get('me') me(@Req() req: any) {
    return {
      success: true,
      data: { accountId: this.actor(req), role: req.platformStaff.role },
    };
  }

  @Get('tenants')
  async listTenants(
    @Query('q') q = '',
    @Query('status') status?: string,
    @Query('limit') limit = '50',
    @Query('skip') skip = '0',
  ) {
    const filter: any = {};
    if (
      status &&
      ['active', 'suspended', 'archived', 'deleted'].includes(status)
    )
      filter.status = status;
    if (q.trim()) {
      const escaped = q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: { $regex: escaped, $options: 'i' } },
        { slug: { $regex: escaped, $options: 'i' } },
      ];
    }
    const take = Math.min(100, Math.max(1, Number(limit) || 50));
    const [rows, total] = await Promise.all([
      this.tenants
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(Math.max(0, Number(skip) || 0))
        .limit(take)
        .lean()
        .exec(),
      this.tenants.countDocuments(filter),
    ]);
    return {
      success: true,
      data: { items: rows.map((item) => this.safeTenant(item)), total },
    };
  }

  @Post('tenants/:id/status')
  @UseGuards(PlatformAdminGuard)
  async tenantStatus(
    @Param('id') id: string,
    @Body() body: TenantStatusDto,
    @Req() req: any,
  ) {
    await this.admin(req);
    if (
      !Types.ObjectId.isValid(id) ||
      !['active', 'suspended', 'archived'].includes(body.status)
    )
      throw new BadRequestException('Invalid tenant or status');
    const tenant = await this.tenants.findById(id).exec();
    if (!tenant) throw new NotFoundException('Tenant not found');
    const before = { status: tenant.status };
    tenant.status = body.status;
    await tenant.save();
    const after = { status: tenant.status };
    await this.record(
      req,
      'tenant.status_changed',
      'tenant',
      id,
      before,
      after,
    );
    return { success: true, data: this.safeTenant(tenant) };
  }

  @Get('products') listProducts() {
    return this.products
      .find()
      .sort({ sortOrder: 1 })
      .lean()
      .exec()
      .then((data) => ({ success: true, data }));
  }
  @Post('products/:code/status')
  @UseGuards(PlatformAdminGuard)
  async productStatus(
    @Param('code') code: string,
    @Body() body: ProductStatusDto,
    @Req() req: any,
  ) {
    await this.admin(req);
    if (!['available', 'coming_soon', 'disabled'].includes(body.status))
      throw new BadRequestException('Invalid product status');
    const product = await this.products
      .findOne({ code: code.toUpperCase() })
      .exec();
    if (!product) throw new NotFoundException('Product not found');
    const before = { status: product.status };
    product.status = body.status;
    await product.save();
    await this.record(
      req,
      'product.status_changed',
      'product',
      product.code,
      before,
      { status: product.status },
    );
    return { success: true, data: product };
  }

  @Get('plans')
  @UseGuards(PlatformBillingGuard)
  async listPlans() {
    return {
      success: true,
      data: await this.plans
        .find()
        .sort({ productCode: 1, code: 1, version: -1 })
        .lean()
        .exec(),
    };
  }
  @Post('plans')
  @UseGuards(PlatformBillingGuard)
  async createPlan(@Body() dto: CreatePlanDto, @Req() req: any) {
    const plan: any = await this.catalog.createPlanVersion(dto);
    await this.record(
      req,
      'plan.version_created',
      'plan',
      String(plan._id),
      undefined,
      {
        productCode: plan.productCode,
        code: plan.code,
        version: plan.version,
        status: plan.status,
      },
    );
    return { success: true, data: plan };
  }
  @Post('plans/:id/publish')
  @UseGuards(PlatformBillingGuard)
  async publishPlan(@Param('id') id: string, @Req() req: any) {
    const plan: any = await this.catalog.publishPlanVersion(id);
    await this.record(
      req,
      'plan.published',
      'plan',
      id,
      { status: 'draft' },
      { status: plan.status, code: plan.code, version: plan.version },
    );
    return { success: true, data: plan };
  }
  @Post('plans/:id/retire')
  @UseGuards(PlatformBillingGuard)
  async retirePlan(@Param('id') id: string, @Req() req: any) {
    const plan: any = await this.catalog.retirePlanVersion(id);
    await this.record(
      req,
      'plan.retired',
      'plan',
      id,
      { status: 'published' },
      { status: plan.status, code: plan.code, version: plan.version },
    );
    return { success: true, data: plan };
  }

  @Get('subscriptions')
  @UseGuards(PlatformBillingGuard)
  async listSubscriptions(
    @Query('tenantId') tenantId?: string,
    @Query('status') status?: string,
  ) {
    const filter: any = {};
    if (tenantId) {
      if (!Types.ObjectId.isValid(tenantId))
        throw new BadRequestException('Invalid tenant ID');
      filter.tenantId = tenantId;
    }
    if (status) filter.status = status;
    const rows = await this.subscriptions
      .find(filter)
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean()
      .exec();
    return {
      success: true,
      data: rows.map((row: any) => ({
        id: String(row._id),
        tenantId: String(row.tenantId),
        productCode: row.productCode,
        plan: row.currentPlan,
        status: row.status,
        isCurrent: row.isCurrent,
        periodEndsAt: row.currentPeriodEndsAt,
      })),
    };
  }
  @Post('subscriptions/:id/status')
  @UseGuards(PlatformBillingGuard)
  async subscriptionStatus(
    @Param('id') id: string,
    @Body() body: ActiveStatusDto,
    @Req() req: any,
  ) {
    if (!['active', 'suspended'].includes(body.status))
      throw new BadRequestException(
        'Platform may set subscription status to active or suspended',
      );
    const row = await this.subscriptions.findById(id).exec();
    if (!row) throw new NotFoundException('Subscription not found');
    if (!['active', 'suspended'].includes(row.status))
      throw new BadRequestException(
        'Only active subscriptions can be suspended and only suspended subscriptions can be restored',
      );
    if (row.status === body.status)
      return {
        success: true,
        data: { id, status: row.status, isCurrent: row.isCurrent },
      };
    const before = { status: row.status, isCurrent: row.isCurrent };
    row.status = body.status;
    await row.save();
    await this.record(
      req,
      'subscription.status_changed',
      'subscription',
      id,
      before,
      {
        status: row.status,
        isCurrent: row.isCurrent,
        tenantId: String(row.tenantId),
      },
    );
    return {
      success: true,
      data: { id, status: row.status, isCurrent: row.isCurrent },
    };
  }

  @Get('accounts')
  @UseGuards(PlatformAdminGuard)
  async searchAccounts(@Query('q') q = '') {
    if (q.trim().length < 3)
      throw new BadRequestException('Enter at least three characters');
    const escaped = q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rows = await this.accounts
      .find({ email: { $regex: escaped, $options: 'i' } })
      .select('email status emailVerified createdAt lastLoginAt')
      .limit(50)
      .lean()
      .exec();
    return {
      success: true,
      data: rows.map((a: any) => ({
        id: String(a._id),
        email: a.email,
        status: a.status,
        emailVerified: a.emailVerified,
        createdAt: a.createdAt,
        lastLoginAt: a.lastLoginAt,
      })),
    };
  }
  @Post('accounts/:id/status')
  @UseGuards(PlatformAdminGuard)
  async accountStatus(
    @Param('id') id: string,
    @Body() body: ActiveStatusDto,
    @Req() req: any,
  ) {
    await this.admin(req);
    if (
      !Types.ObjectId.isValid(id) ||
      !['active', 'suspended'].includes(body.status)
    )
      throw new BadRequestException('Invalid account or status');
    const account = await this.accounts.findById(id).exec();
    if (!account) throw new NotFoundException('Account not found');
    if (body.status === 'suspended') await this.protectLastPlatformAdmin(id);
    const before = { status: account.status };
    account.status = body.status;
    await account.save();
    if (body.status === 'suspended')
      await this.identity.revokeAccountSessions(id);
    await this.record(
      req,
      'account.status_changed',
      'account',
      id,
      before,
      { status: account.status },
      { email: account.email },
    );
    return { success: true, data: { id, status: account.status } };
  }

  @Post('support-sessions')
  async startSupport(@Body() body: SupportSessionDto, @Req() req: any) {
    this.supportRole(req);
    if (
      !Types.ObjectId.isValid(body.tenantId) ||
      !body.reason?.trim() ||
      body.reason.trim().length > 500
    )
      throw new BadRequestException(
        'Tenant ID and a support reason (up to 500 characters) are required',
      );
    if (!(await this.tenants.exists({ _id: body.tenantId })))
      throw new NotFoundException('Tenant not found');
    const session = await this.support.create({
      actorAccountId: new Types.ObjectId(this.actor(req)),
      tenantId: new Types.ObjectId(body.tenantId),
      reason: body.reason.trim(),
      scope: 'read_only',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });
    await this.record(
      req,
      'support_session.started',
      'support_session',
      String(session._id),
      undefined,
      { tenantId: body.tenantId, expiresAt: session.expiresAt },
      { reason: session.reason, scope: session.scope },
    );
    return {
      success: true,
      data: {
        id: String(session._id),
        tenantId: body.tenantId,
        scope: session.scope,
        expiresAt: session.expiresAt,
      },
    };
  }
  @Post('emulations')
  @UseGuards(RateLimitGuard)
  @RateLimit(5, 60 * 60 * 1000)
  async startTenantEmulation(@Body() body: EmulateTenantDto, @Req() req: any) {
    if (req.platformStaff?.role !== 'platform_admin') {
      throw new ForbiddenException('Platform administrator access required');
    }
    const reason = body.reason?.trim();
    if (
      !reason ||
      reason.length > 500 ||
      !Types.ObjectId.isValid(body.tenantId)
    ) {
      throw new BadRequestException(
        'An active company and a reason (up to 500 characters) are required',
      );
    }
    const tenant = await this.tenants
      .findOne({ _id: body.tenantId, status: 'active' })
      .lean()
      .exec();
    if (!tenant) throw new NotFoundException('Active company not found');
    const targetAccountId = String(tenant.ownerAccountId);
    const targetAccount = await this.identity.findById(targetAccountId);
    if (!targetAccount || targetAccount.status !== 'active') {
      throw new ForbiddenException('The company owner account is unavailable');
    }
    const ownerMembership = await this.memberships
      .findOne({
        tenantId: tenant._id,
        accountId: tenant.ownerAccountId,
        status: 'active',
        isOwner: true,
      })
      .lean()
      .exec();
    if (!ownerMembership)
      throw new ForbiddenException(
        'The company has no active owner membership',
      );
    const expiresAt = new Date(Date.now() + 20 * 60 * 1000);
    const session = await this.support.create({
      actorAccountId: new Types.ObjectId(this.actor(req)),
      tenantId: tenant._id,
      reason,
      scope: 'tenant_admin_emulation',
      expiresAt,
    });
    const token = await this.jwt.signAsync(
      {
        accountId: targetAccountId,
        tenantId: String(tenant._id),
        membershipId: String(ownerMembership._id),
        product: 'crm',
        actorAccountId: this.actor(req),
        emulationSessionId: String(session._id),
      },
      { expiresIn: '20m' },
    );
    await this.record(
      req,
      'tenant.emulation.started',
      'tenant',
      String(tenant._id),
      undefined,
      { emulationSessionId: String(session._id), expiresAt },
      { reason },
    );
    return {
      success: true,
      data: {
        token,
        sessionId: String(session._id),
        tenantId: String(tenant._id),
        tenantName: tenant.name,
        expiresAt,
      },
    };
  }

  @Get('support-sessions/:id/summary')
  async supportSummary(@Param('id') id: string, @Req() req: any) {
    this.supportRole(req);
    const session = await this.support
      .findOne({
        _id: id,
        actorAccountId: this.actor(req),
        scope: 'read_only',
        endedAt: null,
        expiresAt: { $gt: new Date() },
      })
      .exec();
    if (!session)
      throw new NotFoundException(
        'Active support session not found or expired',
      );
    const tenant = await this.tenants.findById(session.tenantId).lean().exec();
    if (!tenant) throw new NotFoundException('Tenant not found');
    const [members, subscriptions] = await Promise.all([
      this.memberships.countDocuments({ tenantId: session.tenantId }),
      this.subscriptions
        .find({ tenantId: session.tenantId })
        .select('productCode status currentPlan.planName currentPeriodEndsAt')
        .lean()
        .exec(),
    ]);
    await this.record(
      req,
      'support_session.summary_viewed',
      'tenant',
      String(session.tenantId),
      undefined,
      undefined,
      { supportSessionId: id, scope: 'read_only' },
    );
    return {
      success: true,
      data: {
        tenant: this.safeTenant(tenant),
        supportExpiresAt: session.expiresAt,
        memberCount: members,
        subscriptions: subscriptions.map((s: any) => ({
          productCode: s.productCode,
          status: s.status,
          planName: s.currentPlan?.planName,
          periodEndsAt: s.currentPeriodEndsAt,
        })),
      },
    };
  }
  @Post('support-sessions/:id/end')
  async endSupport(@Param('id') id: string, @Req() req: any) {
    this.supportRole(req);
    const session = await this.support
      .findOne({ _id: id, actorAccountId: this.actor(req), endedAt: null })
      .exec();
    if (!session) throw new NotFoundException('Support session not found');
    session.endedAt = new Date();
    await session.save();
    await this.record(
      req,
      'support_session.ended',
      'support_session',
      id,
      { tenantId: String(session.tenantId) },
      { endedAt: session.endedAt },
    );
    return { success: true, data: { id, endedAt: session.endedAt } };
  }

  @Get('audit-logs')
  @UseGuards(PlatformAdminGuard)
  async auditLogs(@Query('limit') limit = '100') {
    const rows = await this.audit
      .find()
      .sort({ createdAt: -1 })
      .limit(Math.min(200, Math.max(1, Number(limit) || 100)))
      .lean()
      .exec();
    return {
      success: true,
      data: rows.map((row: any) => ({
        id: String(row._id),
        actorAccountId: String(row.actorAccountId),
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        before: row.before,
        after: row.after,
        metadata: row.metadata,
        ip: row.ip,
        createdAt: row.createdAt,
      })),
    };
  }
  @Get('staff')
  @UseGuards(PlatformAdminGuard)
  async listStaff() {
    return {
      success: true,
      data: await this.staff.find().sort({ createdAt: -1 }).lean().exec(),
    };
  }
  @Post('staff')
  @UseGuards(PlatformAdminGuard)
  async grantStaff(@Body() body: PlatformStaffDto, @Req() req: any) {
    await this.admin(req);
    if (
      !Types.ObjectId.isValid(body.accountId) ||
      !['platform_admin', 'support_agent', 'billing_admin'].includes(body.role)
    )
      throw new BadRequestException(
        'Valid account ID and platform role are required',
      );
    if (!(await this.accounts.exists({ _id: body.accountId })))
      throw new NotFoundException('Account not found');
    if (body.role !== 'platform_admin')
      await this.protectLastPlatformAdmin(body.accountId);
    const staff = await this.staff
      .findOneAndUpdate(
        { accountId: body.accountId },
        { $set: { role: body.role, active: true } },
        { upsert: true, returnDocument: 'after', runValidators: true },
      )
      .exec();
    await this.record(
      req,
      'platform_staff.granted',
      'platform_staff',
      body.accountId,
      undefined,
      { role: body.role, active: true },
    );
    return { success: true, data: staff };
  }
  @Post('staff/:accountId/revoke')
  @UseGuards(PlatformAdminGuard)
  async revokeStaff(@Param('accountId') accountId: string, @Req() req: any) {
    await this.admin(req);
    if (accountId === this.actor(req))
      throw new HttpException(
        'You cannot revoke your own platform access',
        HttpStatus.CONFLICT,
      );
    await this.protectLastPlatformAdmin(accountId);
    const staff = await this.staff
      .findOneAndUpdate(
        { accountId },
        { $set: { active: false } },
        { returnDocument: 'after' },
      )
      .exec();
    if (!staff) throw new NotFoundException('Platform staff record not found');
    await this.record(
      req,
      'platform_staff.revoked',
      'platform_staff',
      accountId,
      { active: true, role: staff.role },
      { active: false, role: staff.role },
    );
    return { success: true, data: { accountId, active: false } };
  }
}
