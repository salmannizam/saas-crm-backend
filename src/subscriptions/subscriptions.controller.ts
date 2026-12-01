import { CancelSubscriptionDto } from '../common/security/action-dtos';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Res,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SkipTenantContext } from '../common/tenancy/skip-tenant-context.decorator';
import {
  ChangeSubscriptionPlanDto,
  StartSubscriptionDto,
} from './dto/start-subscription.dto';
import { RefundDto } from './dto/refund.dto';
import { BillingContactDto } from './dto/start-subscription.dto';
import { SubscriptionsService } from './subscriptions.service';
import { RateLimit } from '../common/security/rate-limit.decorator';
import { RateLimitGuard } from '../common/security/rate-limit.guard';

@Controller('tenants/:tenantId/billing')
@UseGuards(JwtAuthGuard)
export class SubscriptionsController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}

  private assertActiveTenant(req: any, tenantId: string) {
    if (req.user?.tenantId !== tenantId)
      throw new ForbiddenException({
        code: 'TENANT_CONTEXT_MISMATCH',
        message: 'Billing company must match the active company context',
      });
  }

  @Get('plans') plans(
    @Param('tenantId') tenantId: string,
    @Query('productCode') productCode: string,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.eligiblePlans(tenantId, productCode);
  }
  @Get('overview') overview(
    @Param('tenantId') tenantId: string,
    @Query('productCode') productCode: string,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.overview(
      tenantId,
      req.user.accountId,
      productCode,
    );
  }
  @Post('subscriptions')
  @RateLimit(20, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  start(
    @Param('tenantId') tenantId: string,
    @Body() dto: StartSubscriptionDto,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.start(tenantId, req.user.accountId, dto);
  }
  @Post('subscriptions/:subscriptionId/plan')
  @RateLimit(20, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  changePlan(
    @Param('tenantId') tenantId: string,
    @Param('subscriptionId') id: string,
    @Body() dto: ChangeSubscriptionPlanDto,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.changePlan(
      tenantId,
      req.user.accountId,
      id,
      dto,
    );
  }
  @Post('subscriptions/:subscriptionId/cancel')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  cancel(
    @Param('tenantId') tenantId: string,
    @Param('subscriptionId') id: string,
    @Body() body: CancelSubscriptionDto,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.cancel(
      tenantId,
      req.user.accountId,
      id,
      body.atPeriodEnd !== false,
    );
  }
  @Post('subscriptions/:subscriptionId/reactivate')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  reactivate(
    @Param('tenantId') tenantId: string,
    @Param('subscriptionId') id: string,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.reactivate(
      tenantId,
      req.user.accountId,
      id,
    );
  }
  @Post('subscriptions/:subscriptionId/retry-payment')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  retry(
    @Param('tenantId') tenantId: string,
    @Param('subscriptionId') id: string,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.retryPayment(
      tenantId,
      req.user.accountId,
      id,
    );
  }
  @Get('invoices') invoices(
    @Param('tenantId') tenantId: string,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.listInvoices(tenantId, req.user.accountId);
  }
  @Post('subscriptions/:subscriptionId/contact')
  @RateLimit(20, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  updateContact(
    @Param('tenantId') tenantId: string,
    @Param('subscriptionId') id: string,
    @Body() contact: BillingContactDto,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.updateBillingContact(
      tenantId,
      req.user.accountId,
      id,
      contact,
    );
  }
  @Post('payments/:attemptId/refund')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  refund(
    @Param('tenantId') tenantId: string,
    @Param('attemptId') id: string,
    @Body() dto: RefundDto,
    @Req() req: any,
  ) {
    this.assertActiveTenant(req, tenantId);
    return this.subscriptionsService.requestRefund(
      tenantId,
      req.user.accountId,
      id,
      dto,
    );
  }
}

@Controller('billing/webhooks')
@SkipTenantContext()
export class BillingWebhookController {
  constructor(private readonly subscriptionsService: SubscriptionsService) {}
  @Post(':providerCode') @HttpCode(200) receive(
    @Param('providerCode') providerCode: string,
    @Body() payload: unknown,
    @Req() req: any,
    @Headers('x-razorpay-signature') razorpaySignature = '',
    @Headers('x-razorpay-event-id') eventId = '',
    @Headers('x-webhook-signature') cashfreeSignature = '',
    @Headers('x-webhook-timestamp') timestamp = '',
  ) {
    return this.subscriptionsService.handleWebhook(
      providerCode,
      payload,
      providerCode === 'cashfree' ? cashfreeSignature : razorpaySignature,
      req.rawBody,
      eventId,
      timestamp,
    );
  }
}

@Controller('billing/return/cashfree')
@SkipTenantContext()
export class BillingReturnController {
  @Get(':tenantId') get(@Param('tenantId') tenantId: string, @Res() res: any) {
    return this.redirect(tenantId, res);
  }
  @Post(':tenantId') post(
    @Param('tenantId') tenantId: string,
    @Res() res: any,
  ) {
    return this.redirect(tenantId, res);
  }
  private redirect(tenantId: string, res: any) {
    if (!/^[a-f0-9]{24}$/i.test(tenantId))
      throw new BadRequestException('Invalid company');
    // Browser redirects never change payment status; only verified webhooks do.
    res.redirect(
      303,
      `${(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '')}/companies/${tenantId}/billing?checkout=returned`,
    );
  }
}
