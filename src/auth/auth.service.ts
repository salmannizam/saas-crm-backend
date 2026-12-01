import { AbuseProtectionService } from '../common/security/abuse-protection.service';
import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { Types } from 'mongoose';
import { createTransport } from 'nodemailer';
import { UsersService } from '../users/users.service';
import { IdentityService } from '../identity/identity.service';
import { MembershipsService } from '../memberships/memberships.service';
import { TenantsService } from '../tenants/tenants.service';
import { RegisterDto } from './dto/register.dto';
import { CreateTenantDto } from '../tenants/dto/create-tenant.dto';
import { Response } from 'express';
import { TenantDatabaseResolver } from '../tenants/tenant-database-resolver.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly abuse: AbuseProtectionService,
    private jwtService: JwtService,
    private usersService: UsersService,
    private identityService: IdentityService,
    private membershipsService: MembershipsService,
    private tenantsService: TenantsService,
    private tenantDatabaseResolver: TenantDatabaseResolver,
    private configService: ConfigService,
  ) {}

  async validateUser(
    email: string,
    password: string,
    ip?: string,
    userAgent?: string,
  ) {
    const account = await this.identityService.findByEmail(email, true);
    if (
      !account ||
      account.status !== 'active' ||
      !(await bcrypt.compare(password, account.passwordHash))
    ) {
      await this.identityService.recordSecurityEvent({
        action: 'login',
        outcome: 'failure',
        accountId: account?._id.toString(),
        email,
        ip,
        userAgent,
      });
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid credentials',
      });
    }
    await this.identityService.markLogin(account._id.toString());
    await this.identityService.recordSecurityEvent({
      action: 'login',
      outcome: 'success',
      accountId: account._id.toString(),
      ip,
      userAgent,
    });
    return account;
  }

  async registerAccount(data: RegisterDto, ip?: string, userAgent?: string) {
    this.assertBcryptPasswordLength(data.password);
    if (await this.identityService.findByEmail(data.email))
      throw new ConflictException('An account with this email already exists');
    if (data.invitationToken) {
      await this.membershipsService.assertInvitationForRegistration(
        data.invitationToken,
        data.email,
      );
    } else if (!data.companyName?.trim() || !data.companySlug?.trim()) {
      throw new ForbiddenException(
        'Company name and URL are required when creating a new account',
      );
    }
    let account: any;
    try {
      account = await this.identityService.createAccount({
        email: data.email,
        passwordHash: await bcrypt.hash(data.password, 12),
      });
      const accountId = account._id.toString();
      const profile = await this.usersService.createInitialProfile(accountId, {
        firstName: data.firstName,
        lastName: data.lastName,
        isSuperAdmin: false,
      });
      if (!data.invitationToken) {
        await this.tenantsService.create(
          {
            name: data.companyName!.trim(),
            slug: data.companySlug!.trim().toLowerCase(),
            businessType: data.businessType ?? 'general',
          },
          accountId,
        );
      }
      await this.identityService.recordSecurityEvent({
        action: 'account.registered',
        outcome: 'success',
        accountId: account._id.toString(),
        email: data.email,
        ip,
        userAgent,
      });
      return {
        success: true,
        message: 'Account registered',
        data: { ...profile, accountId: account._id.toString() },
      };
    } catch (error) {
      if (account?._id) {
        await this.usersService.deleteProfilesForAccount(
          account._id.toString(),
        );
        await this.identityService.deleteAccount(account._id.toString());
      }
      if ((error as any)?.code === 11000)
        throw new ConflictException(
          'An account with this email already exists',
        );
      throw error;
    }
  }

  async login(
    account: any,
    tenantId: string | undefined,
    userAgent: string | undefined,
    res: Response,
  ) {
    const tenants = await this.membershipsService.listAccountTenants(
      account._id.toString(),
    );
    if (!tenants.length) {
      const invitations = await this.membershipsService.listPendingInvitations(
        account._id.toString(),
      );
      if (!invitations.length)
        return {
          success: true,
          data: {
            requiresCompany: true,
            tenants: [],
            onboardingToken: this.jwtService.sign(
              {
                sub: account._id.toString(),
                purpose: 'company-onboarding',
                product: 'crm',
              },
              { expiresIn: '10m' },
            ),
          },
        };
      return {
        success: true,
        data: {
          requiresTenantSelection: true,
          tenants: invitations,
          invitationOnly: true,
          selectionToken: this.jwtService.sign(
            {
              sub: account._id.toString(),
              purpose: 'invitation-selection',
              product: 'crm',
            },
            { expiresIn: '5m' },
          ),
        },
      };
    }
    if (tenantId && !tenants.some((tenant) => tenant.tenantId === tenantId))
      throw new ForbiddenException('Company access is unavailable');
    if (!tenantId && tenants.length > 1) {
      const selectionToken = this.jwtService.sign(
        {
          sub: account._id.toString(),
          purpose: 'tenant-selection',
          product: 'crm',
        },
        { expiresIn: '5m' },
      );
      return {
        success: true,
        data: { requiresTenantSelection: true, tenants, selectionToken },
      };
    }
    return this.issueTenantSession(
      account._id.toString(),
      tenantId || tenants[0].tenantId,
      userAgent,
      res,
    );
  }

  async selectTenant(
    selectionToken: string,
    tenantId: string,
    userAgent: string | undefined,
    res: Response,
    invitationToken?: string,
  ) {
    let payload: any;
    try {
      payload = this.jwtService.verify(selectionToken);
    } catch {
      throw new UnauthorizedException(
        'Tenant selection expired; sign in again',
      );
    }
    if (
      !['tenant-selection', 'invitation-selection'].includes(payload.purpose) ||
      payload.product !== 'crm'
    )
      throw new UnauthorizedException('Invalid tenant selection');
    if (payload.purpose === 'invitation-selection') {
      // The invitation bearer and the short-lived proof of password authentication must both be valid.
      if (!invitationToken)
        throw new UnauthorizedException('Invitation token is required');
      const accepted = await this.membershipsService.acceptInvitation(
        invitationToken,
        payload.sub,
      );
      if (accepted.data.tenantId !== tenantId)
        throw new UnauthorizedException(
          'Invitation does not match the selected company',
        );
    }
    return this.issueTenantSession(payload.sub, tenantId, userAgent, res);
  }

  async createFirstCompany(
    onboardingToken: string,
    dto: CreateTenantDto,
    userAgent: string | undefined,
    res: Response,
  ) {
    let payload: any;
    try {
      payload = this.jwtService.verify(onboardingToken);
    } catch {
      throw new UnauthorizedException('Company setup expired; sign in again');
    }
    if (payload.purpose !== 'company-onboarding' || payload.product !== 'crm')
      throw new UnauthorizedException('Invalid company setup');
    const created = await this.tenantsService.create(dto, payload.sub);
    const session = await this.issueTenantSession(
      payload.sub,
      created.data.id,
      userAgent,
      res,
    );
    return { ...session, data: { ...session.data, company: created.data } };
  }

  async switchTenant(
    accountId: string,
    tenantId: string,
    sessionId: string,
    userAgent: string | undefined,
    res: Response,
  ) {
    const result = await this.issueTenantSession(
      accountId,
      tenantId,
      userAgent,
      res,
    );
    await this.identityService.revokeSession(sessionId);
    return result;
  }

  async acceptInvitationInSession(
    accountId: string,
    invitationToken: string,
    userAgent: string | undefined,
    res: Response,
  ) {
    const accepted = await this.membershipsService.acceptInvitation(
      invitationToken,
      accountId,
    );
    return this.issueTenantSession(
      accountId,
      accepted.data.tenantId,
      userAgent,
      res,
    );
  }

  private async issueTenantSession(
    accountId: string,
    tenantId: string,
    userAgent: string | undefined,
    res: Response,
  ) {
    await this.tenantDatabaseResolver.resolve(tenantId);
    const context = await this.membershipsService.resolveTenantContext(
      accountId,
      tenantId,
    );
    if (!context.membershipId)
      throw new ForbiddenException('Company membership is unavailable');
    const user = await this.usersService.findByAccountAndTenant(
      accountId,
      tenantId,
    );
    if (!user || !user.isActive)
      throw new UnauthorizedException('Company profile is unavailable');
    const refreshToken = randomBytes(48).toString('base64url');
    const expiryDays = Number(
      this.configService.get('JWT_REFRESH_EXPIRES_IN_DAYS') || 30,
    );
    const session = await this.identityService.createSession({
      accountId: new Types.ObjectId(accountId),
      tenantId: new Types.ObjectId(tenantId),
      product: 'crm',
      membershipId: new Types.ObjectId(context.membershipId),
      refreshTokenHash: this.hash(refreshToken),
      expiresAt: new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000),
      userAgent,
    } as any);
    const accessToken = this.accessToken(
      user,
      accountId,
      context,
      session._id.toString(),
    );
    this.setCookies(res, accessToken, refreshToken, expiryDays);
    return {
      success: true,
      message: 'Login successful',
      data: this.publicUser(user, accountId, context),
    };
  }

  async refreshToken(refreshToken: string, res: Response, userAgent?: string) {
    const session = await this.identityService.findSessionByRefreshHash(
      this.hash(refreshToken),
    );
    if (!session) {
      this.clearCookies(res);
      throw new UnauthorizedException('Session expired; sign in again');
    }
    const account = await this.identityService.findById(
      session.accountId.toString(),
    );
    if (!account || account.status !== 'active') {
      await this.identityService.revokeSession(session._id.toString());
      this.clearCookies(res);
      throw new UnauthorizedException('Account unavailable');
    }
    let context: any;
    let user: any;
    try {
      context = await this.membershipsService.resolveTenantContext(
        account._id.toString(),
        session.tenantId.toString(),
      );
      if (context.membershipId !== session.membershipId.toString())
        throw new Error('Membership changed');
      user = await this.usersService.findByAccountAndTenant(
        account._id.toString(),
        session.tenantId.toString(),
      );
      if (!user || !user.isActive) throw new Error('Profile inactive');
    } catch {
      await this.identityService.revokeSession(session._id.toString());
      this.clearCookies(res);
      throw new UnauthorizedException('Company access changed; sign in again');
    }
    const nextRefresh = randomBytes(48).toString('base64url');
    const expiryDays = Number(
      this.configService.get('JWT_REFRESH_EXPIRES_IN_DAYS') || 30,
    );
    const nextSession = await this.identityService.createSession({
      accountId: session.accountId,
      tenantId: session.tenantId,
      product: session.product,
      membershipId: session.membershipId,
      refreshTokenHash: this.hash(nextRefresh),
      expiresAt: new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000),
      userAgent,
    } as any);
    const rotated = await this.identityService.rotateSession(
      session._id.toString(),
      nextSession._id.toString(),
    );
    if (!rotated) {
      await this.identityService.revokeSession(nextSession._id.toString());
      this.clearCookies(res);
      throw new UnauthorizedException('Session already used; sign in again');
    }
    this.setCookies(
      res,
      this.accessToken(
        user,
        account._id.toString(),
        context,
        nextSession._id.toString(),
      ),
      nextRefresh,
      expiryDays,
    );
    return { success: true, message: 'Session refreshed' };
  }

  async logout(
    res: Response,
    sessionId?: string,
    accountId?: string,
    ip?: string,
    userAgent?: string,
  ) {
    if (sessionId) await this.identityService.revokeSession(sessionId);
    else if (accountId)
      await this.identityService.revokeAccountSessions(accountId);
    if (accountId)
      await this.identityService.recordSecurityEvent({
        action: 'logout',
        outcome: 'success',
        accountId,
        ip,
        userAgent,
      });
    this.clearCookies(res);
    return { success: true, message: 'Logged out successfully' };
  }

  async revokeOtherSessions(
    accountId: string,
    currentSessionId: string,
    ip?: string,
    userAgent?: string,
  ) {
    const result = await this.identityService.revokeOtherSessions(
      accountId,
      currentSessionId,
    );
    await this.identityService.recordSecurityEvent({
      action: 'sessions.revoked_other',
      outcome: 'success',
      accountId,
      ip,
      userAgent,
      details: { revokedCount: result.data.revokedCount },
    });
    return result;
  }

  async requestPasswordReset(email: string, ip?: string, userAgent?: string) {
    // Reserve before rotating tokens, including unknown addresses to keep responses uniform.
    await this.abuse.securityEmail(email);
    const account = await this.identityService.findByEmail(email);
    if (account?.status === 'active') {
      const token = randomBytes(32).toString('hex');
      await this.identityService.storePasswordReset(
        account._id.toString(),
        this.hash(token),
        new Date(Date.now() + 30 * 60 * 1000),
      );
      try {
        await this.sendSecurityEmail(
          account.email,
          'Reset your password',
          `/reset-password?token=${token}`,
          'This link expires in 30 minutes.',
        );
      } catch (error) {
        console.error('Password reset email delivery failed', {
          errorName: error instanceof Error ? error.name : 'UnknownException',
        });
      }
    }
    await this.identityService.recordSecurityEvent({
      action: 'password_reset.requested',
      outcome: 'requested',
      accountId: account?._id.toString(),
      email,
      ip,
      userAgent,
    });
    return {
      success: true,
      message:
        'If that account exists, password reset instructions have been sent.',
    };
  }

  async completePasswordReset(
    token: string,
    password: string,
    ip?: string,
    userAgent?: string,
  ) {
    this.assertBcryptPasswordLength(password);
    if (!/^[a-f0-9]{64}$/i.test(token))
      throw new UnauthorizedException('Reset link is invalid or expired');
    const tokenHash = this.hash(token);
    const account = await this.identityService.findPasswordReset(tokenHash);
    if (!account)
      throw new UnauthorizedException('Reset link is invalid or expired');
    const completed = await this.identityService.completePasswordReset(
      account._id.toString(),
      tokenHash,
      await bcrypt.hash(password, 12),
    );
    if (!completed)
      throw new UnauthorizedException('Reset link is invalid or expired');
    await this.identityService.recordSecurityEvent({
      action: 'password_reset.completed',
      outcome: 'success',
      accountId: account._id.toString(),
      ip,
      userAgent,
    });
    return {
      success: true,
      message: 'Password updated. Sign in with your new password.',
    };
  }

  async sendEmailVerification(
    accountId: string,
    ip?: string,
    userAgent?: string,
  ) {
    const account = await this.identityService.findById(accountId);
    if (!account || account.status !== 'active')
      throw new UnauthorizedException('Account unavailable');
    if (account.emailVerified)
      return { success: true, message: 'Email is already verified' };
    await this.abuse.securityEmail(account.email);
    const token = randomBytes(32).toString('hex');
    await this.identityService.storeEmailVerification(
      accountId,
      this.hash(token),
      new Date(Date.now() + 24 * 60 * 60 * 1000),
    );
    await this.sendSecurityEmail(
      account.email,
      'Verify your email',
      `/verify-email?token=${token}`,
      'This link expires in 24 hours.',
    );
    await this.identityService.recordSecurityEvent({
      action: 'email_verification.sent',
      outcome: 'requested',
      accountId,
      ip,
      userAgent,
    });
    return {
      success: true,
      message: 'Verification instructions have been sent',
    };
  }

  async verifyEmail(token: string, ip?: string, userAgent?: string) {
    if (
      !/^[a-f0-9]{64}$/i.test(token) ||
      !(await this.identityService.verifyEmail(this.hash(token)))
    ) {
      throw new UnauthorizedException(
        'Verification link is invalid or expired',
      );
    }
    await this.identityService.recordSecurityEvent({
      action: 'email_verification.completed',
      outcome: 'success',
      ip,
      userAgent,
    });
    return { success: true, message: 'Email verified' };
  }

  async requestEmailChange(
    accountId: string,
    email: string,
    ip?: string,
    userAgent?: string,
  ) {
    const normalized = email.trim().toLowerCase();
    const current = await this.identityService.findById(accountId);
    if (!current || current.email === normalized)
      return {
        success: true,
        message:
          'If this is a different email, verification instructions have been sent.',
      };
    await this.abuse.securityEmail(normalized);
    const token = randomBytes(32).toString('hex');
    await this.identityService.prepareEmailChange(
      accountId,
      normalized,
      this.hash(token),
      new Date(Date.now() + 24 * 60 * 60 * 1000),
    );
    await this.sendSecurityEmail(
      normalized,
      'Confirm your new sign-in email',
      `/verify-email?change=1&token=${token}`,
      'This link expires in 24 hours.',
    );
    await this.identityService.recordSecurityEvent({
      action: 'account_email_change.requested',
      outcome: 'requested',
      accountId,
      ip,
      userAgent,
    });
    return {
      success: true,
      message: 'Verification instructions have been sent to the new address.',
    };
  }

  async completeEmailChange(token: string, ip?: string, userAgent?: string) {
    if (!/^[a-f0-9]{64}$/i.test(token))
      throw new UnauthorizedException(
        'Email change link is invalid or expired',
      );
    const account = await this.identityService.completeEmailChange(
      this.hash(token),
    );
    if (!account)
      throw new UnauthorizedException(
        'Email change link is invalid or expired',
      );
    await this.identityService.recordSecurityEvent({
      action: 'account_email_change.completed',
      outcome: 'success',
      accountId: account._id.toString(),
      ip,
      userAgent,
    });
    return {
      success: true,
      message: 'Sign-in email updated. Sign in again with the new address.',
    };
  }

  private async sendSecurityEmail(
    to: string,
    subject: string,
    path: string,
    expiryText: string,
  ) {
    const host = this.configService.get<string>('SMTP_HOST');
    const user = this.configService.get<string>('SMTP_USER');
    const pass = this.configService.get<string>('SMTP_PASSWORD');
    const from = this.configService.get<string>('SMTP_FROM') || user;
    if (!host || !user || !pass || !from)
      throw new Error(
        'Identity email delivery is not configured (SMTP_HOST, SMTP_USER, SMTP_PASSWORD, SMTP_FROM)',
      );
    const transport = createTransport({
      disableFileAccess: true,
      disableUrlAccess: true,
      requireTLS: process.env.NODE_ENV === 'production',
      connectionTimeout: 15000,
      socketTimeout: 30000,
      host,
      port: Number(this.configService.get('SMTP_PORT') || 587),
      secure: String(this.configService.get('SMTP_SECURE')) === 'true',
      auth: { user, pass },
    });
    const url = `${(this.configService.get<string>('FRONTEND_URL') || 'http://localhost:3000').replace(/\/$/, '')}${path}`;
    await transport.sendMail({
      from,
      to,
      subject,
      text: `${subject}\n${url}\n${expiryText}`,
      html: `<p>${subject}</p><p><a href="${url}">Continue</a></p><p>${expiryText}</p>`,
    });
  }

  private accessToken(
    user: any,
    accountId: string,
    context: any,
    sessionId: string,
  ) {
    return this.jwtService.sign({
      sub: user._id.toString(),
      accountId,
      tenantId: context.tenantId,
      membershipId: context.membershipId,
      product: 'crm',
      sessionId,
    });
  }

  private publicUser(user: any, accountId: string, context: any) {
    return {
      userId: user._id,
      accountId,
      tenantId: context.tenantId,
      membershipId: context.membershipId,
      product: 'crm',
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      roleId: user.roleId,
      roleName: user.roleName,
      permissions: user.permissions || [],
      products: ['crm'],
    };
  }

  private setCookies(
    res: Response,
    accessToken: string,
    refreshToken: string,
    refreshDays = 30,
  ) {
    const secure = this.configService.get<string>('NODE_ENV') === 'production';
    res.cookie('access_token', accessToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      maxAge: 15 * 60 * 1000,
      path: '/',
    });
    res.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      maxAge: refreshDays * 24 * 60 * 60 * 1000,
      path: '/',
    });
  }

  private clearCookies(res: Response) {
    res.clearCookie('access_token', { path: '/' });
    res.clearCookie('refresh_token', { path: '/' });
  }

  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private assertBcryptPasswordLength(password: string) {
    if (Buffer.byteLength(password, 'utf8') > 72) {
      throw new BadRequestException(
        'Password must be no longer than 72 UTF-8 bytes',
      );
    }
  }
}
