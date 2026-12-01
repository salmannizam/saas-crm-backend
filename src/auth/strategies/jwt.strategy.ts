import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { UsersService } from 'src/users/users.service';
import { IdentityService } from 'src/identity/identity.service';
import { MembershipsService } from 'src/memberships/memberships.service';
import { getJwtAccessSecret } from '../jwt-secret';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  PlatformAuditLog,
  PlatformStaff,
  PlatformSupportSession,
} from '../../platform/schemas/platform.schema';
import { Tenant } from '../../tenants/schemas/tenant.schema';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    private usersService: UsersService,
    private identityService: IdentityService,
    private membershipsService: MembershipsService,
    private configService: ConfigService,
    @InjectModel(PlatformStaff.name)
    private platformStaff: Model<PlatformStaff>,
    @InjectModel(PlatformSupportSession.name)
    private supportSessions: Model<PlatformSupportSession>,
    @InjectModel(Tenant.name) private tenants: Model<Tenant>,
    @InjectModel(PlatformAuditLog.name)
    private platformAudit: Model<PlatformAuditLog>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: any) => {
          if (req?.headers?.['x-platform-emulation-mode'] === '1') {
            return req?.headers?.['x-platform-emulation-token'] || null;
          }
          const emulationToken = req?.headers?.['x-platform-emulation-token'];
          if (typeof emulationToken === 'string' && emulationToken.length)
            return emulationToken;
          return (
            req?.cookies?.access_token ||
            ExtractJwt.fromAuthHeaderAsBearerToken()(req)
          );
        },
      ]),
      ignoreExpiration: false,
      passReqToCallback: true,
      secretOrKey: getJwtAccessSecret(configService),
    });
  }

  async validate(req: any, payload: any) {
    if (payload.emulationSessionId) {
      return this.validateTenantEmulation(req, payload);
    }
    const requestedTenantId = req?.headers?.['x-tenant-id'];
    if (
      !payload.accountId ||
      !payload.tenantId ||
      payload.product !== 'crm' ||
      !payload.sessionId
    ) {
      throw new UnauthorizedException(
        'Session is no longer valid; sign in again',
      );
    }
    if (requestedTenantId && requestedTenantId !== payload.tenantId)
      throw new ForbiddenException({
        code: 'TENANT_CONTEXT_MISMATCH',
        message: 'Company context does not match this session',
      });
    if (
      !(await this.identityService.isSessionActive(
        payload.sessionId,
        payload.accountId,
      ))
    )
      throw new UnauthorizedException('Session revoked; sign in again');
    const tenantContext = await this.membershipsService.resolveTenantContext(
      payload.accountId,
      payload.tenantId,
    );
    if (tenantContext.membershipId !== payload.membershipId)
      throw new UnauthorizedException('Company membership changed');
    const user = await this.usersService.findByAccountAndTenant(
      payload.accountId,
      tenantContext.tenantId,
    );

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found or inactive');
    }

    const account =
      payload.accountId &&
      (await this.identityService.findById(payload.accountId));
    if (
      !account ||
      account.status !== 'active' ||
      user.accountId !== account._id.toString()
    ) {
      throw new UnauthorizedException('Account unavailable');
    }

    const roleId = user.roleId as any;

    const userInfo = {
      userId: user._id.toString(),
      accountId: account._id.toString(),
      product: payload.product,
      sessionId: payload.sessionId,
      ...tenantContext,
      email: user.email,
      roleId: roleId?.toString(),
      roleName: user?.roleName,
      permissions: user?.permissions || [],
      canViewHierarchy: user?.canViewHierarchy || false,
      firstName: user.firstName,
      lastName: user.lastName,
      isSuperAdmin: user.isSuperAdmin,
      reportingToUserId: user.reportingToUserId?._id?.toString(),
    };
    // console.log('userInfo', userInfo);

    return userInfo;
  }

  private async validateTenantEmulation(req: any, payload: any) {
    const sessionId = String(payload.emulationSessionId);
    const actorAccountId = String(payload.actorAccountId || '');
    const tenantId = String(payload.tenantId || '');
    if (
      !payload.accountId ||
      !actorAccountId ||
      !tenantId ||
      !payload.product ||
      payload.product !== 'crm'
    ) {
      throw new UnauthorizedException('Emulation session is invalid');
    }
    if (
      req?.headers?.['x-tenant-id'] &&
      req.headers['x-tenant-id'] !== tenantId
    ) {
      throw new ForbiddenException({
        code: 'TENANT_CONTEXT_MISMATCH',
        message: 'Company context does not match this emulation session',
      });
    }
    const path = String(req?.originalUrl || req?.path || '').split('?')[0];
    if (
      path.includes('/auth/') &&
      !path.endsWith('/auth/me') &&
      !path.endsWith('/auth/emulation/end')
    ) {
      throw new ForbiddenException(
        'Account security actions are disabled while emulating a company',
      );
    }
    const [staff, session, actor, tenant] = await Promise.all([
      this.platformStaff
        .findOne({
          accountId: actorAccountId,
          active: true,
          role: 'platform_admin',
        })
        .lean()
        .exec(),
      this.supportSessions
        .findOne({
          _id: sessionId,
          actorAccountId,
          tenantId,
          scope: 'tenant_admin_emulation',
          endedAt: null,
          expiresAt: { $gt: new Date() },
        })
        .lean()
        .exec(),
      this.identityService.findById(actorAccountId),
      this.tenants.findOne({ _id: tenantId, status: 'active' }).lean().exec(),
    ]);
    if (!staff || actor?.status !== 'active' || !session || !tenant) {
      throw new UnauthorizedException('Emulation session expired or revoked');
    }
    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(
        String(req?.method || '').toUpperCase(),
      )
    ) {
      await this.platformAudit.create({
        actorAccountId: actorAccountId,
        action: 'tenant.emulation.mutation_requested',
        resourceType: 'tenant_api_request',
        resourceId: String(req?.originalUrl || req?.path || '')
          .split('?')[0]
          .slice(0, 300),
        metadata: {
          tenantId,
          emulationSessionId: sessionId,
          reason: session.reason,
          method: String(req.method).toUpperCase(),
          targetAccountId: String(payload.accountId),
        },
        ip: req.ip,
        userAgent: req.headers?.['user-agent'],
      });
    }
    const context = await this.membershipsService.resolveTenantContext(
      payload.accountId,
      tenantId,
    );
    const user = await this.usersService.findByAccountAndTenant(
      payload.accountId,
      tenantId,
    );
    const account = await this.identityService.findById(payload.accountId);
    if (!user?.isActive || account?.status !== 'active') {
      throw new UnauthorizedException(
        'The company administrator is unavailable',
      );
    }
    return {
      userId: user._id.toString(),
      accountId: account._id.toString(),
      product: 'crm',
      sessionId,
      ...context,
      email: user.email,
      roleId: user.roleId?.toString(),
      roleName: user.roleName,
      permissions: user.permissions || [],
      canViewHierarchy: user.canViewHierarchy || false,
      firstName: user.firstName,
      lastName: user.lastName,
      isSuperAdmin: false,
      reportingToUserId: user.reportingToUserId?._id?.toString(),
      isPlatformEmulation: true,
      platformActorAccountId: actorAccountId,
      emulationSessionId: sessionId,
      emulationReason: session.reason,
      emulationExpiresAt: session.expiresAt,
    };
  }
}
