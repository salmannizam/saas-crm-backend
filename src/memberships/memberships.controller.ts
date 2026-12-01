import { AssignOfficesDto } from '../common/security/action-dtos';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateInvitationDto } from './dto/create-invitation.dto';
import { MembershipsService } from './memberships.service';
import { SkipTenantContext } from '../common/tenancy/skip-tenant-context.decorator';
import { RateLimit } from '../common/security/rate-limit.decorator';
import { RateLimitGuard } from '../common/security/rate-limit.guard';

@Controller('tenants/:tenantId')
@UseGuards(JwtAuthGuard)
@SkipTenantContext()
export class TenantMembershipsController {
  constructor(private readonly membershipsService: MembershipsService) {}

  @Get('members')
  list(@Param('tenantId') tenantId: string, @Req() req: any) {
    return this.membershipsService.listMembers(tenantId, req.user.accountId);
  }

  @Post('invitations')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  invite(
    @Param('tenantId') tenantId: string,
    @Body() dto: CreateInvitationDto,
    @Req() req: any,
  ) {
    return this.membershipsService.createInvitation(
      tenantId,
      req.user.accountId,
      dto,
    );
  }

  @Post('invitations/:invitationId/resend')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(RateLimitGuard)
  resend(
    @Param('tenantId') tenantId: string,
    @Param('invitationId') invitationId: string,
    @Req() req: any,
  ) {
    return this.membershipsService.resendInvitation(
      tenantId,
      invitationId,
      req.user.accountId,
    );
  }

  @Delete('invitations/:invitationId')
  revokeInvitation(
    @Param('tenantId') tenantId: string,
    @Param('invitationId') invitationId: string,
    @Req() req: any,
  ) {
    return this.membershipsService.revokeInvitation(
      tenantId,
      invitationId,
      req.user.accountId,
    );
  }

  @Post('members/:membershipId/suspend')
  suspend(
    @Param('tenantId') tenantId: string,
    @Param('membershipId') membershipId: string,
    @Req() req: any,
  ) {
    return this.membershipsService.changeMemberStatus(
      tenantId,
      membershipId,
      req.user.accountId,
      'suspend',
    );
  }

  @Post('members/:membershipId/reactivate')
  reactivate(
    @Param('tenantId') tenantId: string,
    @Param('membershipId') membershipId: string,
    @Req() req: any,
  ) {
    return this.membershipsService.changeMemberStatus(
      tenantId,
      membershipId,
      req.user.accountId,
      'reactivate',
    );
  }

  @Delete('members/:membershipId')
  revokeMember(
    @Param('tenantId') tenantId: string,
    @Param('membershipId') membershipId: string,
    @Req() req: any,
  ) {
    return this.membershipsService.changeMemberStatus(
      tenantId,
      membershipId,
      req.user.accountId,
      'revoke',
    );
  }

  @Patch('members/:membershipId/offices')
  assignOffices(
    @Param('tenantId') tenantId: string,
    @Param('membershipId') membershipId: string,
    @Body() body: AssignOfficesDto,
    @Req() req: any,
  ) {
    return this.membershipsService.assignMemberOffices(
      tenantId,
      membershipId,
      req.user.accountId,
      body.officeIds || [],
      body.allOffices === true,
    );
  }

  @Post('members/leave')
  leave(@Param('tenantId') tenantId: string, @Req() req: any) {
    return this.membershipsService.leaveTenant(tenantId, req.user.accountId);
  }
}

@Controller('invitations')
@SkipTenantContext()
export class InvitationsController {
  constructor(private readonly membershipsService: MembershipsService) {}

  @Get(':token')
  get(@Param('token') token: string) {
    return this.membershipsService.getInvitation(token);
  }

  @Post(':token/accept')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(JwtAuthGuard, RateLimitGuard)
  accept(@Param('token') token: string, @Req() req: any) {
    return this.membershipsService.acceptInvitation(token, req.user.accountId);
  }

  @Post(':token/decline')
  @RateLimit(10, 60 * 60 * 1000)
  @UseGuards(JwtAuthGuard, RateLimitGuard)
  decline(@Param('token') token: string, @Req() req: any) {
    return this.membershipsService.declineInvitation(token, req.user.accountId);
  }
}
