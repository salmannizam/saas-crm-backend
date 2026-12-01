import {
  Body,
  Controller,
  Post,
  Res,
  UseGuards,
  Get,
  Req,
  Delete,
  UnauthorizedException,
} from '@nestjs/common';
import { Response, Request } from 'express';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { SkipTenantContext } from '../common/tenancy/skip-tenant-context.decorator';
import {
  AcceptInvitationDto,
  ChangeAccountEmailDto,
  CompletePasswordResetDto,
  CreateFirstCompanyDto,
  RequestPasswordResetDto,
  SelectTenantDto,
  SwitchTenantDto,
  VerifyEmailDto,
} from './dto/password-reset.dto';
import { RateLimit } from '../common/security/rate-limit.decorator';
import { RateLimitGuard } from '../common/security/rate-limit.guard';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PlatformSupportSession } from '../platform/schemas/platform.schema';

@Controller('auth')
@SkipTenantContext()
export class AuthController {
  constructor(
    private authService: AuthService,
    private usersService: UsersService,
    @InjectModel(PlatformSupportSession.name)
    private supportSessions: Model<PlatformSupportSession>,
  ) {}

  @UseGuards(JwtAuthGuard)
  @Post('emulation/end')
  async endEmulation(@Req() req: Request) {
    const user = (req as any).user;
    if (!user?.isPlatformEmulation || !user.emulationSessionId) {
      throw new UnauthorizedException('No active company emulation session');
    }
    await this.supportSessions
      .updateOne(
        {
          _id: user.emulationSessionId,
          actorAccountId: user.platformActorAccountId,
          tenantId: user.tenantId,
          endedAt: null,
        },
        { $set: { endedAt: new Date() } },
      )
      .exec();
    return { success: true, data: { ended: true } };
  }

  @Post('login')
  @RateLimit(10, 15 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const account = await this.authService.validateUser(
      dto.email,
      dto.password,
      req.ip,
      req.headers['user-agent'],
    );
    (req as any).securityAccountId = String(account._id);
    return this.authService.login(
      account,
      dto.tenantId,
      req.headers['user-agent'],
      res,
    );
  }

  @Post('select-tenant')
  @RateLimit(10, 15 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  async selectTenant(
    @Body() body: SelectTenantDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authService.selectTenant(
      body.selectionToken,
      body.tenantId,
      req.headers['user-agent'],
      res,
      body.invitationToken,
    );
  }

  @Post('create-first-company')
  @RateLimit(5, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  async createFirstCompany(
    @Body() body: CreateFirstCompanyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { onboardingToken, ...company } = body;
    return this.authService.createFirstCompany(
      onboardingToken,
      company,
      req.headers['user-agent'],
      res,
    );
  }

  @UseGuards(JwtAuthGuard, RateLimitGuard)
  @RateLimit(10, 15 * 60 * 1000)
  @Post('switch-tenant')
  async switchTenant(
    @Body() body: SwitchTenantDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = (req as any).user;
    return this.authService.switchTenant(
      user.accountId,
      body.tenantId,
      user.sessionId,
      req.headers['user-agent'],
      res,
    );
  }

  @UseGuards(JwtAuthGuard, RateLimitGuard)
  @RateLimit(10, 60 * 60 * 1000)
  @Post('accept-invitation')
  async acceptInvitation(
    @Body() body: AcceptInvitationDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authService.acceptInvitationInSession(
      (req as any).user.accountId,
      body.token,
      req.headers['user-agent'],
      res,
    );
  }

  @Post('password-reset')
  @RateLimit(5, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  requestPasswordReset(
    @Body() body: RequestPasswordResetDto,
    @Req() req: Request,
  ) {
    return this.authService.requestPasswordReset(
      body.email,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @Post('password-reset/complete')
  @RateLimit(10, 15 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  completePasswordReset(
    @Body() body: CompletePasswordResetDto,
    @Req() req: Request,
  ) {
    return this.authService.completePasswordReset(
      body.token,
      body.password,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @Post('email-verification/complete')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  verifyEmail(@Body() body: VerifyEmailDto, @Req() req: Request) {
    return this.authService.verifyEmail(
      body.token,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @UseGuards(JwtAuthGuard, RateLimitGuard)
  @RateLimit(5, 60 * 60 * 1000)
  @Post('email-verification')
  sendEmailVerification(@Req() req: Request) {
    return this.authService.sendEmailVerification(
      (req as any).user.accountId,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @UseGuards(JwtAuthGuard, RateLimitGuard)
  @RateLimit(3, 60 * 60 * 1000)
  @Post('account/email')
  requestEmailChange(@Body() body: ChangeAccountEmailDto, @Req() req: Request) {
    return this.authService.requestEmailChange(
      (req as any).user.accountId,
      body.email,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @Post('account/email/complete')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  completeEmailChange(@Body() body: VerifyEmailDto, @Req() req: Request) {
    return this.authService.completeEmailChange(
      body.token,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @Post('register')
  @RateLimit(5, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  async register(@Body() dto: RegisterDto, @Req() req: Request) {
    return this.authService.registerAccount(
      dto,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @Post('refresh')
  @RateLimit(30, 15 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const refreshToken = req.cookies?.refresh_token;
    if (!refreshToken) {
      throw new UnauthorizedException('No refresh token');
    }
    return this.authService.refreshToken(
      refreshToken,
      res,
      req.headers['user-agent'],
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.authService.logout(
      res,
      (req as any).user.sessionId,
      (req as any).user.accountId,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @UseGuards(JwtAuthGuard)
  @Delete('sessions')
  async revokeOtherSessions(@Req() req: Request) {
    return this.authService.revokeOtherSessions(
      (req as any).user.accountId,
      (req as any).user.sessionId,
      req.ip,
      req.headers['user-agent'],
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  async getMe(@Req() req: Request) {
    const identity = (req as any).user;
    const user = await this.usersService.findByAccountAndTenant(
      identity.accountId,
      identity.tenantId,
    );
    return {
      success: true,
      data: {
        ...user,
        tenantId: identity.tenantId,
        membershipId: identity.membershipId,
        product: identity.product,
      },
    };
  }
}
