import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { EmailsService } from '../emails/emails.service';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import {
  TenantEvent,
  TenantEventDocument,
} from '../tenants/schemas/tenant-event.schema';
import { Account, AccountDocument } from '../identity/schemas/account.schema';
import { CreateInvitationDto } from './dto/create-invitation.dto';
import { Invitation, InvitationDocument } from './schemas/invitation.schema';
import { Membership, MembershipDocument } from './schemas/membership.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  runWithTenant,
  getTenantContext,
  runWithoutTenant,
} from '../common/tenancy/tenant-context';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { OfficesService } from '../offices/offices.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';

const INVITE_TEMPLATE_CODE = 'TENANT_INVITATION';

@Injectable()
export class MembershipsService {
  constructor(
    @InjectModel(Membership.name)
    private readonly membershipModel: Model<MembershipDocument>,
    @InjectModel(Invitation.name)
    private readonly invitationModel: Model<InvitationDocument>,
    @InjectModel(Tenant.name)
    private readonly tenantModel: Model<TenantDocument>,
    @InjectModel(TenantEvent.name)
    private readonly eventModel: Model<TenantEventDocument>,
    @InjectModel(Account.name)
    private readonly accountModel: Model<AccountDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
    private readonly emailsService: EmailsService,
    private readonly officesService: OfficesService,
    private readonly subscriptionsService: SubscriptionsService,
  ) {}

  async accessibleTenantIds(accountId: string) {
    const memberships = await this.membershipModel
      .find({ accountId, status: 'active' })
      .select('tenantId')
      .lean()
      .exec();
    return memberships.map((membership: any) => membership.tenantId);
  }

  async listAccountTenants(accountId: string) {
    const memberships = await this.membershipModel
      .find({ accountId, status: 'active' })
      .select('tenantId isOwner')
      .lean()
      .exec();
    const ids = [
      ...new Set(
        memberships.map((membership: any) => membership.tenantId.toString()),
      ),
    ];
    const owned = await this.tenantModel
      .find({ ownerAccountId: accountId, status: 'active' })
      .select('_id')
      .lean()
      .exec();
    for (const tenant of owned)
      if (!ids.includes(tenant._id.toString())) ids.push(tenant._id.toString());
    const tenants = await this.tenantModel
      .find({ _id: { $in: ids }, status: 'active' })
      .select('name slug')
      .sort({ name: 1 })
      .lean()
      .exec();
    const membershipByTenant = new Map(
      memberships.map((membership: any) => [
        membership.tenantId.toString(),
        membership,
      ]),
    );
    return tenants.map((tenant: any) => ({
      tenantId: tenant._id.toString(),
      name: tenant.name,
      slug: tenant.slug,
      membershipId: (
        membershipByTenant.get(tenant._id.toString()) as any
      )?._id?.toString(),
    }));
  }

  async getMembershipStatus(tenantId: string, accountId: string) {
    const membership = await this.membershipModel
      .findOne({ tenantId, accountId })
      .select('status')
      .lean()
      .exec();
    return membership?.status || null;
  }

  async getRoleForMembership(tenantId: string, accountId: string) {
    const membership = await this.membershipModel
      .findOne({ tenantId, accountId, status: 'active' })
      .select('roleId')
      .lean()
      .exec();
    if (!membership?.roleId) return null;
    return this.roleModel
      .findOne({ _id: membership.roleId, tenantId, isActive: true })
      .select('name code permissions canViewHierarchy')
      .lean()
      .exec();
  }

  async getOfficeScope(tenantId: string, accountId: string) {
    const membership = await this.membershipModel
      .findOne({ tenantId, accountId, status: 'active' })
      .select('officeIds allOffices isOwner')
      .lean()
      .exec();
    if (!membership) return { officeIds: [], allOffices: false };
    if (membership.isOwner) return { officeIds: [], allOffices: true };
    const role = membership.roleId
      ? await this.roleModel
          .findOne({ _id: membership.roleId, tenantId, isActive: true })
          .select('officeScope')
          .lean()
          .exec()
      : null;
    if (membership.allOffices !== false || role?.officeScope === 'all')
      return { officeIds: [], allOffices: true };
    return {
      officeIds: (membership.officeIds || []).map((id: any) => id.toString()),
      allOffices: false,
    };
  }

  async assignMemberOffices(
    tenantId: string,
    membershipId: string,
    actorAccountId: string,
    officeIds: string[],
    allOffices: boolean,
  ) {
    await this.assertOwner(tenantId, actorAccountId);
    return runWithTenant({ tenantId }, async () => {
      const assignment = await this.officesService.assignMembershipOffices(
        membershipId,
        officeIds,
        allOffices,
      );
      const membership = await this.membershipModel
        .findOneAndUpdate(
          {
            _id: membershipId,
            tenantId,
            isOwner: { $ne: true },
            status: 'active',
          },
          { $set: assignment },
          { returnDocument: 'after' },
        )
        .populate('accountId', 'email')
        .populate('officeIds', 'name code')
        .lean()
        .exec();
      if (!membership)
        throw new NotFoundException('Active company membership not found');
      await this.record(tenantId, actorAccountId, 'member_offices_updated', {
        membershipId,
        officeIds,
        allOffices,
      });
      return {
        success: true,
        data: {
          id: membership._id.toString(),
          officeIds: (membership.officeIds || []).map(
            (office: any) => office._id?.toString?.() || office.toString(),
          ),
          allOffices: membership.allOffices,
        },
      };
    });
  }

  async assignRole(
    tenantId: string,
    accountId: string,
    roleId: string | null,
    actor: any,
  ) {
    if (!roleId || !Types.ObjectId.isValid(roleId))
      throw new BadRequestException('An active tenant role must be assigned');
    if (!actor?.userId || !actor.permissions?.includes('role.update'))
      throw new ForbiddenException('Role update permission is required');
    return this.subscriptionsService.withResourceWrite(tenantId, async () => {
      const role = await this.roleModel
        .findOne({ _id: roleId, tenantId, isActive: true })
        .lean();
      if (!role)
        throw new BadRequestException(
          'Role must be active and belong to this company',
        );
      if (
        role.permissions.some(
          (permission) => !actor.permissions.includes(permission),
        ) ||
        (role.canViewHierarchy && !actor.canViewHierarchy) ||
        (role.officeScope === 'all' && getTenantContext()?.allOffices !== true)
      )
        throw new ForbiddenException(
          'You cannot assign access that you do not hold',
        );
      const membership = await this.membershipModel
        .findOneAndUpdate(
          { tenantId, accountId, status: 'active', isOwner: { $ne: true } },
          { $set: { roleId: role._id } },
          { returnDocument: 'after' },
        )
        .exec();
      if (!membership)
        throw new NotFoundException('Active company membership not found');
      await this.eventModel.create({
        tenantId,
        accountId: actor.accountId,
        action: 'member_role_changed',
        details: {
          membershipId: String(membership._id),
          roleId: String(role._id),
        },
      });
      return membership;
    });
  }

  async getMembershipStatuses(tenantId: string, accountIds: string[]) {
    if (!tenantId || !accountIds.length) return new Map<string, string>();
    const members = await this.membershipModel
      .find({ tenantId, accountId: { $in: accountIds } })
      .select('accountId status')
      .lean()
      .exec();
    return new Map(
      members.map((member: any) => [
        member.accountId.toString(),
        member.status,
      ]),
    );
  }

  async listPendingInvitations(accountId: string) {
    const account = await this.accountModel
      .findById(accountId)
      .select('email')
      .lean()
      .exec();
    if (!account) return [];
    const invitations = await this.invitationModel
      .find({
        email: account.email.toLowerCase(),
        status: 'pending',
        expiresAt: { $gt: new Date() },
      })
      .select('tenantId')
      .lean()
      .exec();
    const ids = [
      ...new Set(invitations.map((invite: any) => invite.tenantId.toString())),
    ];
    const tenants = await this.tenantModel
      .find({ _id: { $in: ids }, status: 'active' })
      .select('name slug')
      .sort({ name: 1 })
      .lean()
      .exec();
    return tenants.map((tenant: any) => ({
      tenantId: tenant._id.toString(),
      name: tenant.name,
      slug: tenant.slug,
    }));
  }

  async resolveTenantContext(accountId: string, requestedTenantId?: string) {
    let tenant: TenantDocument | null = null;
    if (requestedTenantId) {
      if (!Types.ObjectId.isValid(requestedTenantId)) {
        throw new BadRequestException({
          code: 'TENANT_CONTEXT_INVALID',
          message: 'Invalid company context',
        });
      }
      tenant = await this.tenantModel.findById(requestedTenantId).exec();
      if (!tenant)
        throw new NotFoundException({
          code: 'TENANT_UNAVAILABLE',
          message: 'Company unavailable',
        });
      if (tenant.status !== 'active') {
        const isOwner = tenant.ownerAccountId.toString() === accountId;
        const activeMembership = isOwner
          ? true
          : await this.membershipModel.exists({
              tenantId: tenant._id,
              accountId,
              status: 'active',
            });
        if (!activeMembership)
          throw new NotFoundException({
            code: 'TENANT_UNAVAILABLE',
            message: 'Company unavailable',
          });
        if (tenant.status === 'suspended')
          throw new ForbiddenException({
            code: 'TENANT_SUSPENDED',
            message: 'Company access is temporarily suspended',
          });
        throw new ForbiddenException({
          code: 'TENANT_UNAVAILABLE',
          message: 'Company is not available for access',
        });
      }
      if (tenant.ownerAccountId.toString() !== accountId) {
        const membership = await this.membershipModel
          .findOne({ tenantId: tenant._id, accountId, status: 'active' })
          .exec();
        if (!membership)
          throw new NotFoundException({
            code: 'TENANT_ACCESS_DENIED',
            message: 'Company unavailable',
          });
        return {
          tenantId: tenant._id.toString(),
          membershipId: membership._id.toString(),
          isTenantOwner: membership.isOwner,
          roleId: membership.roleId?.toString(),
        };
      }
      let ownerMembership = await this.membershipModel
        .findOne({
          tenantId: tenant._id,
          accountId,
          status: 'active',
          isOwner: true,
        })
        .exec();
      if (!ownerMembership) {
        ownerMembership = await this.createOwnerMembership(
          tenant._id.toString(),
          accountId,
        );
      }
      return {
        tenantId: tenant._id.toString(),
        membershipId: ownerMembership?._id.toString(),
        isTenantOwner: true,
        roleId: ownerMembership?.roleId?.toString(),
      };
    }

    const memberships = await this.membershipModel
      .find({ accountId, status: 'active' })
      .select('tenantId')
      .lean()
      .exec();
    const ids = [
      ...new Set(
        memberships.map((membership: any) => membership.tenantId.toString()),
      ),
    ];
    const owned = await this.tenantModel
      .find({ ownerAccountId: accountId, status: 'active' })
      .select('_id')
      .lean()
      .exec();
    for (const item of owned)
      if (!ids.includes(item._id.toString())) ids.push(item._id.toString());
    if (ids.length !== 1) {
      throw new BadRequestException({
        code: ids.length ? 'TENANT_SELECTION_REQUIRED' : 'TENANT_REQUIRED',
        message: ids.length
          ? 'Select a company to continue'
          : 'Create or join a company to continue',
      });
    }
    return this.resolveTenantContext(accountId, ids[0]);
  }

  async createOwnerMembership(tenantId: string, accountId: string) {
    const adminRole = await this.roleModel
      .findOne({ tenantId, code: 'TENANT_ADMIN', isSystemRole: true })
      .select('_id')
      .lean()
      .exec();
    const membership = await this.membershipModel
      .findOneAndUpdate(
        { tenantId, accountId },
        {
          $set: {
            status: 'active',
            isOwner: true,
            ...(adminRole && { roleId: adminRole._id }),
          },
          $setOnInsert: { joinedAt: new Date() },
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      )
      .exec();
    await this.ensureTenantProfile(accountId, tenantId);
    return membership;
  }

  async listMembers(tenantId: string, accountId: string) {
    await this.assertMember(tenantId, accountId);
    await this.invitationModel.updateMany(
      { tenantId, status: 'pending', expiresAt: { $lte: new Date() } },
      { $set: { status: 'expired' } },
    );
    const [members, invitations] = await Promise.all([
      this.membershipModel
        .find({ tenantId, status: { $ne: 'invited' } })
        .populate('accountId', 'email')
        .populate('roleId', 'name officeScope')
        .sort({ createdAt: 1 })
        .lean()
        .exec(),
      this.invitationModel
        .find({ tenantId, status: { $in: ['pending', 'expired'] } })
        .select('-tokenHash')
        .sort({ createdAt: -1 })
        .lean()
        .exec(),
    ]);
    return {
      success: true,
      data: {
        members: members.map((member: any) => ({
          id: member._id.toString(),
          accountId:
            member.accountId?._id?.toString?.() ??
            member.accountId?.toString?.(),
          email: member.accountId?.email ?? '',
          status: member.status,
          isOwner: member.isOwner,
          roleName: member.roleId?.name || '',
          roleOfficeScope: member.roleId?.officeScope || 'assigned',
          officeIds: (member.officeIds || []).map((id: any) => id.toString()),
          allOffices: member.allOffices !== false,
          joinedAt: member.joinedAt,
          createdAt: member.createdAt,
        })),
        invitations: invitations.map((invite: any) => ({
          id: invite._id.toString(),
          email: invite.email,
          status: invite.status,
          expiresAt: invite.expiresAt,
          lastSentAt: invite.lastSentAt,
        })),
      },
    };
  }

  async createInvitation(
    tenantId: string,
    actorAccountId: string,
    dto: CreateInvitationDto,
  ) {
    return this.subscriptionsService.withResourceWrite(tenantId, () =>
      this.createInvitationWithQuota(tenantId, actorAccountId, dto),
    );
  }

  private async createInvitationWithQuota(
    tenantId: string,
    actorAccountId: string,
    dto: CreateInvitationDto,
  ) {
    const tenant = await this.assertOwner(tenantId, actorAccountId);
    const email = dto.email.trim().toLowerCase();
    const existingAccountId = await this.accountIdForEmail(email);
    const existingMember = existingAccountId
      ? await this.membershipModel.findOne({
          tenantId,
          accountId: existingAccountId,
        })
      : null;
    if (existingMember?.status === 'active')
      throw new ConflictException('This account is already a company member');
    if (existingMember?.status === 'suspended')
      throw new ConflictException(
        'This membership is suspended; reactivate it from member management',
      );

    const oldInvite = await this.invitationModel
      .findOne({ tenantId, email })
      .select('+tokenHash')
      .exec();
    if (oldInvite?.status === 'pending' && oldInvite.expiresAt > new Date()) {
      throw new ConflictException(
        'An invitation is already pending; resend it instead',
      );
    }
    if (oldInvite?.status === 'pending') {
      oldInvite.status = 'expired';
      await oldInvite.save();
    }
    const reservedSeats =
      await this.subscriptionsService.getReservedSeatCount(tenantId);
    await this.subscriptionsService.assertTenantUsageLimit(
      tenantId,
      'CRM',
      'seats',
      reservedSeats + 1,
    );
    const reusableId =
      oldInvite?.status === 'expired' ? oldInvite._id.toString() : undefined;
    return this.issueInvitation(tenant, actorAccountId, email, reusableId);
  }

  async resendInvitation(
    tenantId: string,
    invitationId: string,
    actorAccountId: string,
  ) {
    return this.subscriptionsService.withResourceWrite(tenantId, () =>
      this.resendInvitationWithQuota(tenantId, invitationId, actorAccountId),
    );
  }

  private async resendInvitationWithQuota(
    tenantId: string,
    invitationId: string,
    actorAccountId: string,
  ) {
    const tenant = await this.assertOwner(tenantId, actorAccountId);
    const invite = await this.invitationModel
      .findOne({ _id: invitationId, tenantId })
      .exec();
    if (!invite || !['pending', 'expired'].includes(invite.status))
      throw new NotFoundException(
        'Invitation not found or no longer resendable',
      );
    const email = invite.email;
    if (invite.status === 'pending') invite.status = 'expired';
    await invite.save();
    const seats =
      await this.subscriptionsService.getReservedSeatCount(tenantId);
    await this.subscriptionsService.assertTenantUsageLimit(
      tenantId,
      'CRM',
      'seats',
      seats + 1,
    );
    return this.issueInvitation(
      tenant,
      actorAccountId,
      email,
      invite._id.toString(),
    );
  }

  async revokeInvitation(
    tenantId: string,
    invitationId: string,
    actorAccountId: string,
  ) {
    await this.assertOwner(tenantId, actorAccountId);
    const invitation = await this.invitationModel.findOneAndUpdate(
      { _id: invitationId, tenantId, status: 'pending' },
      { $set: { status: 'revoked' } },
      { returnDocument: 'after' },
    );
    if (!invitation)
      throw new NotFoundException('Pending invitation not found');
    await this.setInvitationMembership(
      invitation.tenantId.toString(),
      actorAccountId,
      invitation.email,
      'revoked',
    );
    await this.record(tenantId, actorAccountId, 'invitation_revoked', {
      email: invitation.email,
    });
    return { success: true };
  }

  async getInvitation(token: string) {
    const invite = await this.findInvitation(token);
    if (invite.status === 'pending' && invite.expiresAt <= new Date()) {
      invite.status = 'expired';
      await invite.save();
    }
    const tenant = await this.tenantModel
      .findById(invite.tenantId)
      .select('name slug status')
      .lean()
      .exec();
    return {
      success: true,
      data: {
        email: invite.email,
        status: invite.status,
        expiresAt: invite.expiresAt,
        company: tenant
          ? { name: tenant.name, slug: tenant.slug, status: tenant.status }
          : null,
      },
    };
  }

  async assertInvitationForRegistration(token: string, email: string) {
    const invitation = await this.getInvitation(token);
    if (
      invitation.data.status !== 'pending' ||
      invitation.data.company?.status !== 'active'
    ) {
      throw new BadRequestException('Invitation is no longer valid');
    }
    if (invitation.data.email.toLowerCase() !== email.trim().toLowerCase()) {
      throw new ForbiddenException(
        'Register with the email address that received this invitation',
      );
    }
  }

  async acceptInvitation(token: string, accountId: string) {
    const invite = await this.findInvitation(token);
    const account = await this.accountModel.findById(accountId).exec();
    if (!account || account.status !== 'active')
      throw new ForbiddenException('Account is unavailable');
    if (account.email.toLowerCase() !== invite.email)
      throw new ForbiddenException(
        'Sign in with the email address that received this invitation',
      );
    return this.subscriptionsService.withResourceWrite(
      String(invite.tenantId),
      () => this.acceptInvitationWithQuota(token, accountId),
    );
  }

  private async acceptInvitationWithQuota(token: string, accountId: string) {
    const invite = await this.findInvitation(token);
    const account = await this.accountModel.findById(accountId).exec();
    if (!account || account.status !== 'active')
      throw new ForbiddenException('Account is unavailable');
    if (account.email.toLowerCase() !== invite.email)
      throw new ForbiddenException(
        'Sign in with the email address that received this invitation',
      );
    if (invite.status === 'accepted')
      return {
        success: true,
        data: { tenantId: invite.tenantId.toString(), status: 'active' },
      };
    if (invite.status !== 'pending' || invite.expiresAt <= new Date()) {
      if (invite.status === 'pending') {
        invite.status = 'expired';
        await invite.save();
      }
      throw new BadRequestException('Invitation is no longer valid');
    }
    const tenant = await this.tenantModel.findById(invite.tenantId).exec();
    if (!tenant || tenant.status !== 'active')
      throw new ForbiddenException('Company is unavailable');

    const currentMembership = await this.membershipModel
      .findOne({ tenantId: tenant._id, accountId: account._id })
      .exec();
    if (currentMembership?.status === 'suspended')
      throw new ForbiddenException(
        'This membership is suspended; contact the company owner',
      );
    if (currentMembership?.status === 'active') {
      invite.status = 'accepted';
      invite.acceptedByAccountId = account._id;
      await invite.save();
      return {
        success: true,
        data: { tenantId: tenant._id.toString(), status: 'active' },
      };
    }

    const activeSeats = await this.membershipModel.countDocuments({
      tenantId: tenant._id,
      status: 'active',
    });
    await this.subscriptionsService.assertTenantUsageLimit(
      tenant._id.toString(),
      'CRM',
      'seats',
      activeSeats + 1,
    );

    await this.membershipModel
      .findOneAndUpdate(
        { tenantId: tenant._id, accountId: account._id },
        {
          $set: {
            status: 'active',
            isOwner: false,
            roleId: await this.defaultMemberRoleId(tenant._id.toString()),
            addedByAccountId: invite.invitedByAccountId,
            joinedAt: new Date(),
          },
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      )
      .exec();
    await this.ensureTenantProfile(accountId, tenant._id.toString());
    invite.status = 'accepted';
    invite.acceptedByAccountId = account._id;
    await invite.save();
    await this.record(tenant._id.toString(), accountId, 'member_joined', {
      email: invite.email,
    });
    return {
      success: true,
      data: { tenantId: tenant._id.toString(), status: 'active' },
    };
  }

  async declineInvitation(token: string, accountId: string) {
    const invite = await this.findInvitation(token);
    const account = await this.accountModel.findById(accountId).exec();
    if (!account || account.email.toLowerCase() !== invite.email)
      throw new ForbiddenException(
        'Sign in with the email address that received this invitation',
      );
    if (invite.status !== 'pending' || invite.expiresAt <= new Date()) {
      if (invite.status === 'pending') {
        invite.status = 'expired';
        await invite.save();
      }
      throw new BadRequestException('Invitation is no longer valid');
    }
    invite.status = 'declined';
    await invite.save();
    await this.setInvitationMembership(
      invite.tenantId.toString(),
      accountId,
      invite.email,
      'revoked',
    );
    await this.record(
      invite.tenantId.toString(),
      accountId,
      'invitation_declined',
      { email: invite.email },
    );
    return { success: true };
  }

  async changeMemberStatus(
    tenantId: string,
    membershipId: string,
    actorAccountId: string,
    action: 'suspend' | 'reactivate' | 'revoke',
  ) {
    return this.subscriptionsService.withResourceWrite(tenantId, () =>
      this.changeMemberStatusWithQuota(
        tenantId,
        membershipId,
        actorAccountId,
        action,
      ),
    );
  }

  private async changeMemberStatusWithQuota(
    tenantId: string,
    membershipId: string,
    actorAccountId: string,
    action: 'suspend' | 'reactivate' | 'revoke',
  ) {
    await this.assertOwner(tenantId, actorAccountId);
    const member = await this.membershipModel
      .findOne({ _id: membershipId, tenantId })
      .populate('accountId', 'email')
      .exec();
    if (!member) throw new NotFoundException('Membership not found');
    if (member.isOwner)
      throw new BadRequestException(
        'The company owner cannot be changed through member management',
      );
    if (
      action === 'suspend' &&
      !['active', 'suspended'].includes(member.status)
    ) {
      throw new BadRequestException('Only active memberships can be suspended');
    }
    if (action === 'reactivate' && member.status !== 'suspended') {
      throw new BadRequestException(
        'Only suspended memberships can be reactivated',
      );
    }
    if (action === 'reactivate') {
      const reservedSeats =
        await this.subscriptionsService.getReservedSeatCount(tenantId);
      await this.subscriptionsService.assertTenantUsageLimit(
        tenantId,
        'CRM',
        'seats',
        reservedSeats + 1,
      );
    }
    if (action === 'revoke' && ['revoked', 'left'].includes(member.status)) {
      throw new BadRequestException('Membership is already inactive');
    }
    const nextStatus =
      action === 'reactivate'
        ? 'active'
        : action === 'suspend'
          ? 'suspended'
          : 'revoked';
    member.status = nextStatus;
    await member.save();
    const email = (member.accountId as any)?.email;
    await this.record(
      tenantId,
      actorAccountId,
      `member_${action === 'reactivate' ? 'reactivated' : action === 'suspend' ? 'suspended' : 'revoked'}`,
      { email },
    );
    return {
      success: true,
      data: { id: member._id.toString(), status: member.status },
    };
  }

  async leaveTenant(tenantId: string, accountId: string) {
    const membership = await this.membershipModel
      .findOne({ tenantId, accountId, status: 'active' })
      .exec();
    if (!membership) throw new NotFoundException('Active membership not found');
    if (membership.isOwner)
      throw new BadRequestException(
        'The company owner must transfer ownership before leaving',
      );
    membership.status = 'left';
    await membership.save();
    await this.record(tenantId, accountId, 'member_left');
    return { success: true };
  }

  private async issueInvitation(
    tenant: TenantDocument,
    actorAccountId: string,
    email: string,
    reuseId?: string,
  ) {
    return runWithTenant({ tenantId: String(tenant._id) }, () =>
      this.issueInvitationInTenant(tenant, actorAccountId, email, reuseId),
    );
  }

  private async issueInvitationInTenant(
    tenant: TenantDocument,
    actorAccountId: string,
    email: string,
    reuseId?: string,
  ) {
    const token = randomBytes(32).toString('hex');
    const ttlDays = Math.max(
      1,
      Number(process.env.TENANT_INVITATION_TTL_DAYS || 7),
    );
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
    let invite: InvitationDocument;
    if (reuseId) {
      invite = (await this.invitationModel
        .findByIdAndUpdate(
          reuseId,
          {
            $set: {
              status: 'pending',
              tokenHash: this.hash(token),
              invitedByAccountId: actorAccountId,
              expiresAt,
              lastSentAt: new Date(),
            },
          },
          { returnDocument: 'after' },
        )
        .exec())!;
    } else {
      try {
        invite = await this.invitationModel.create({
          tenantId: tenant._id,
          email,
          tokenHash: this.hash(token),
          status: 'pending',
          invitedByAccountId: new Types.ObjectId(actorAccountId),
          expiresAt,
        });
      } catch (error) {
        if ((error as any)?.code === 11000)
          throw new ConflictException(
            'An invitation is already pending; resend it instead',
          );
        throw error;
      }
    }

    const baseUrl = (
      process.env.FRONTEND_URL || 'http://localhost:3000'
    ).replace(/\/$/, '');
    await this.ensureInvitationTemplate();
    try {
      await runWithTenant({ tenantId: tenant._id.toString() }, () =>
        this.emailsService.queueTemplateEmail(INVITE_TEMPLATE_CODE, email, {
          companyName: tenant.name,
          inviteUrl: `${baseUrl}/invitations/${token}`,
          expiresInDays: ttlDays,
        }),
      );
    } catch (error) {
      // Do not return or persist the clear token. Invitation can be resent after SMTP/queue recovery.
      invite.status = 'expired';
      await invite.save();
      throw error;
    }
    await this.setInvitationMembership(
      tenant._id.toString(),
      actorAccountId,
      email,
      'invited',
    );
    await this.record(tenant._id.toString(), actorAccountId, 'member_invited', {
      email,
      expiresAt,
    });
    return {
      success: true,
      data: {
        id: invite._id.toString(),
        email: invite.email,
        status: invite.status,
        expiresAt: invite.expiresAt,
      },
    };
  }

  private async ensureInvitationTemplate() {
    try {
      await this.emailsService.getTemplateByCode(INVITE_TEMPLATE_CODE);
    } catch {
      try {
        await this.emailsService.createTemplate({
          code: INVITE_TEMPLATE_CODE,
          name: 'Company invitation',
          type: 'TRANSACTIONAL',
          subject: 'You are invited to join {{companyName}}',
          body: '<p>You have been invited to join <strong>{{companyName}}</strong>.</p><p><a href="{{inviteUrl}}">Accept invitation</a></p><p>This link expires in {{expiresInDays}} days.</p>',
        });
      } catch {
        // A concurrent invitation may have created the shared default template.
        await this.emailsService.getTemplateByCode(INVITE_TEMPLATE_CODE);
      }
    }
  }

  private async findInvitation(token: string) {
    if (!/^[a-f0-9]{64}$/i.test(token))
      throw new NotFoundException('Invitation not found');
    const invite = await this.invitationModel
      .findOne({ tokenHash: this.hash(token) })
      .select('+tokenHash')
      .exec();
    if (!invite) throw new NotFoundException('Invitation not found');
    return invite;
  }

  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private async accountIdForEmail(email: string) {
    const account = await this.accountModel
      .findOne({ email })
      .select('_id status')
      .exec();
    if (account?.status === 'suspended')
      throw new ConflictException('This account is currently unavailable');
    return account?._id ?? null;
  }

  private async setInvitationMembership(
    tenantId: string,
    actorAccountId: string,
    email: string,
    status: 'invited' | 'revoked',
  ) {
    const account = await this.accountModel
      .findOne({ email })
      .select('_id')
      .exec();
    if (!account) return;
    const current = await this.membershipModel
      .findOne({ tenantId, accountId: account._id })
      .exec();
    if (current?.status === 'active' || current?.status === 'suspended') return;
    if (current) {
      current.status = status;
      current.addedByAccountId = new Types.ObjectId(actorAccountId);
      await current.save();
      return;
    }
    if (status === 'invited') {
      await this.membershipModel.create({
        tenantId: new Types.ObjectId(tenantId),
        accountId: account._id,
        status,
        isOwner: false,
        addedByAccountId: new Types.ObjectId(actorAccountId),
      });
    }
  }

  private async ensureTenantProfile(accountId: string, tenantId: string) {
    const existing = await runWithoutTenant(() =>
      this.userModel.findOne({ accountId, tenantId }).select('_id').exec(),
    );
    if (existing) return existing;
    const source = await runWithoutTenant(() =>
      this.userModel.findOne({ accountId }).sort({ createdAt: 1 }).exec(),
    );
    if (source) {
      const profile: any = source.toObject({ depopulate: true });
      delete profile._id;
      delete profile.__v;
      delete profile.createdAt;
      delete profile.updatedAt;
      delete profile.password;
      profile.tenantId = new Types.ObjectId(tenantId);
      profile.roleId = null;
      profile.reportingToUserId = null;
      profile.isSuperAdmin = false;
      profile.isActive = true;
      return this.createTenantProfileIdempotently(profile, accountId, tenantId);
    }

    // Accounts created by platform provisioning or older identity migrations may
    // not have a legacy CRM profile to copy. Build the tenant profile from identity.
    const account = await this.accountModel
      .findById(accountId)
      .select('email status')
      .lean()
      .exec();
    if (!account || account.status !== 'active')
      throw new NotFoundException('Account is unavailable for this company');
    const firstName = account.email.split('@')[0]?.trim() || 'User';
    return this.createTenantProfileIdempotently(
      {
        accountId: new Types.ObjectId(accountId),
        tenantId: new Types.ObjectId(tenantId),
        firstName,
        isActive: true,
        isSuperAdmin: false,
      } as any,
      accountId,
      tenantId,
    );
  }

  private async createTenantProfileIdempotently(
    profile: any,
    accountId: string,
    tenantId: string,
  ) {
    try {
      return await this.userModel.create(profile);
    } catch (error) {
      if ((error as any)?.code !== 11000) throw error;
      const winner = await runWithoutTenant(() =>
        this.userModel.findOne({ accountId, tenantId }).exec(),
      );
      if (winner) return winner;
      throw error;
    }
  }

  private async defaultMemberRoleId(tenantId: string) {
    const role = await this.roleModel
      .findOne({ tenantId, code: 'MEMBER', isSystemRole: true })
      .select('_id')
      .lean()
      .exec();
    return role?._id ?? null;
  }

  async assertMember(tenantId: string, accountId: string) {
    const tenant = await this.tenantModel
      .findById(tenantId)
      .select('status ownerAccountId')
      .exec();
    if (!tenant || tenant.status !== 'active')
      throw new NotFoundException('Company unavailable');
    const isOwner = tenant.ownerAccountId.toString() === accountId;
    const membership = isOwner
      ? null
      : await this.membershipModel
          .findOne({ tenantId, accountId, status: 'active' })
          .exec();
    if (!isOwner && !membership)
      throw new NotFoundException('Company unavailable');
    return tenant;
  }

  private async assertOwner(tenantId: string, accountId: string) {
    const tenant = await this.tenantModel.findById(tenantId).exec();
    if (!tenant || tenant.status !== 'active')
      throw new NotFoundException('Company not found');
    if (tenant.ownerAccountId.toString() === accountId) return tenant;
    const member = await this.membershipModel
      .findOne({ tenantId, accountId, status: 'active', isOwner: true })
      .exec();
    if (!member)
      throw new ForbiddenException('Only a company owner can manage members');
    return tenant;
  }

  private async record(
    tenantId: string,
    accountId: string,
    action: string,
    details?: Record<string, unknown>,
  ) {
    await this.eventModel.create({
      tenantId: new Types.ObjectId(tenantId),
      accountId: new Types.ObjectId(accountId),
      action,
      details,
    });
  }
}
