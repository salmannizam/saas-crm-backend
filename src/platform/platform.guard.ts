import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PlatformStaff } from './schemas/platform.schema';

@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(
    @InjectModel(PlatformStaff.name)
    private readonly staffModel: Model<PlatformStaff>,
  ) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    if (!request.user?.accountId) throw new UnauthorizedException();
    const staff = await this.staffModel
      .findOne({ accountId: request.user.accountId, active: true })
      .lean()
      .exec();
    if (!staff) throw new ForbiddenException('Platform staff access required');
    request.platformStaff = staff;
    return true;
  }
}

@Injectable()
export class PlatformAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (
      context.switchToHttp().getRequest().platformStaff?.role !==
      'platform_admin'
    )
      throw new ForbiddenException('Platform administrator access required');
    return true;
  }
}

@Injectable()
export class PlatformBillingGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const role = context.switchToHttp().getRequest().platformStaff?.role;
    if (!['platform_admin', 'billing_admin'].includes(role))
      throw new ForbiddenException('Platform billing access required');
    return true;
  }
}
