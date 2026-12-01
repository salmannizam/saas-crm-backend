import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { MembershipsService } from '../../memberships/memberships.service';
import { UsersService } from '../../users/users.service';
import { runWithTenant } from './tenant-context';
import { SKIP_TENANT_CONTEXT } from './skip-tenant-context.decorator';

@Injectable()
export class TenantContextInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly membershipsService: MembershipsService,
    private readonly usersService: UsersService,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<any>> {
    const skip = this.reflector.getAllAndOverride<boolean>(
      SKIP_TENANT_CONTEXT,
      [context.getHandler(), context.getClass()],
    );
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (skip || !user?.accountId) return next.handle();

    const requestedTenantId = request.headers['x-tenant-id'] || user.tenantId;
    const resolved = await this.membershipsService.resolveTenantContext(
      user.accountId,
      Array.isArray(requestedTenantId)
        ? requestedTenantId[0]
        : requestedTenantId,
    );
    const profile = await this.usersService.findByAccountAndTenant(
      user.accountId,
      resolved.tenantId,
    );
    if (!profile)
      throw new ForbiddenException({
        code: 'TENANT_PROFILE_UNAVAILABLE',
        message: 'Company profile is not available',
      });
    request.user = {
      ...user,
      ...profile,
      userId: profile._id,
      accountId: user.accountId,
      ...resolved,
    };

    return new Observable((subscriber) =>
      runWithTenant(
        {
          tenantId: resolved.tenantId,
          actorId: String(profile._id),
          ipAddress: String(request.ip || '').slice(0, 64),
          userAgent: String(request.headers['user-agent'] || '').slice(0, 512),
          officeIds: profile.officeIds || [],
          allOffices: profile.allOffices !== false,
        },
        () => next.handle().subscribe(subscriber),
      ),
    );
  }
}
