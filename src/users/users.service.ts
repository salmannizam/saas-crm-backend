import { hasCompanyRecordAccess } from '../common/security/record-access';
import { PERMISSIONS } from '../common/constants/permissions';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from './schemas/user.schema';
import { IdentityService } from '../identity/identity.service';
import { runWithTenant } from '../common/tenancy/tenant-context';
import { MembershipsService } from '../memberships/memberships.service';
import { getTenantContext } from '../common/tenancy/tenant-context';

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name)
    private userModel: Model<UserDocument>,
    private identityService: IdentityService,
    private membershipsService: MembershipsService,
  ) {}

  async findByAccountAndTenant(accountId: string, tenantId: string) {
    return runWithTenant({ tenantId }, async () => {
      const user = await this.userModel
        .findOne({ accountId, tenantId })
        .populate('roleId')
        .populate('accountId', 'email status')
        .populate('reportingToUserId', 'firstName lastName accountId')
        .lean()
        .exec();
      if (!user) return null;
      const profile: any = this.toResponse(user);
      profile.membershipStatus =
        await this.membershipsService.getMembershipStatus(tenantId, accountId);
      const tenantRole = await this.membershipsService.getRoleForMembership(
        tenantId,
        accountId,
      );
      profile.roleId =
        tenantRole?._id?.toString?.() ||
        (tenantRole as any)?._id?.toString?.() ||
        null;
      profile.roleName = tenantRole?.name || '';
      profile.permissions = tenantRole?.permissions || [];
      profile.canViewHierarchy = tenantRole?.canViewHierarchy || false;
      const officeScope = await this.membershipsService.getOfficeScope(
        tenantId,
        accountId,
      );
      profile.officeIds = officeScope.officeIds;
      profile.allOffices = officeScope.allOffices;
      return profile;
    });
  }

  async findById(id: string, currentUser: any) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid user ID format');
    }

    const user = await this.userModel
      .findById(id)
      .populate('roleId')
      .populate('accountId', 'email status')
      .populate('reportingToUserId', 'firstName lastName accountId')
      .lean();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    await this.assertUserAccess(id, currentUser);

    const profile = this.toResponse(user);
    const tenantId = getTenantContext()?.tenantId;
    if (tenantId && profile.accountId)
      profile.membershipStatus =
        await this.membershipsService.getMembershipStatus(
          tenantId,
          profile.accountId,
        );
    return profile;
  }

  async assertActiveTenantMember(userId: string, tenantId: string) {
    if (!Types.ObjectId.isValid(userId) || !Types.ObjectId.isValid(tenantId))
      throw new BadRequestException('Invalid company user');
    const user = await this.userModel
      .findOne({
        _id: new Types.ObjectId(userId),
        tenantId: new Types.ObjectId(tenantId),
      })
      .select('_id accountId isActive')
      .lean()
      .exec();
    if (!user || !user.isActive || !user.accountId)
      throw new NotFoundException('Active company user not found');
    await this.membershipsService.assertMember(
      tenantId,
      String((user.accountId as any)._id || user.accountId),
    );
    return user;
  }

  async createUser(data: any, currentUser: any) {
    const tenantId = currentUser?.tenantId;
    if (!tenantId || !currentUser?.accountId)
      throw new ForbiddenException('Company context is required');
    await this.membershipsService.assertMember(tenantId, currentUser.accountId);
    const account = await this.identityService.findByEmail(data.email);
    if (!account || account.status !== 'active')
      throw new NotFoundException(
        'This account is not registered. Invite the person to the company first.',
      );
    await this.membershipsService.assertMember(
      tenantId,
      account._id.toString(),
    );
    if (await this.userModel.exists({ accountId: account._id, tenantId }))
      throw new ConflictException(
        'This account already has a CRM profile in this company',
      );

    let roleId = null;
    if (data.roleId && data.roleId !== '') {
      if (!Types.ObjectId.isValid(data.roleId)) {
        throw new BadRequestException('Invalid role ID format');
      }
      roleId = new Types.ObjectId(data.roleId);
    }

    const user = await this.userModel.create({
      firstName: data.firstName.trim(),
      lastName: data.lastName?.trim(),
      phone: data.phone,
      roleId,
      accountId: account._id,
      reportingToUserId: data.reportingToUserId || null,
      isActive: true,
      isSuperAdmin: false,
    });
    const created = await this.userModel
      .findById(user._id)
      .populate('accountId', 'email status')
      .populate('roleId')
      .populate('reportingToUserId', 'firstName lastName accountId')
      .lean()
      .exec();
    const profile = this.toResponse(created);
    profile.membershipStatus = 'active';
    return profile;
  }

  async createInitialProfile(
    accountId: string,
    data: { firstName: string; lastName?: string; isSuperAdmin?: boolean },
  ) {
    const account = await this.identityService.findById(accountId);
    if (!account) throw new NotFoundException('Account not found');
    const user = await this.userModel.create({
      accountId: new Types.ObjectId(accountId),
      firstName: data.firstName.trim(),
      lastName: data.lastName?.trim(),
      isActive: true,
      isSuperAdmin: data.isSuperAdmin || false,
    });
    const created = await this.userModel
      .findById(user._id)
      .populate('accountId', 'email status')
      .lean()
      .exec();
    return this.toResponse(created);
  }

  async deleteProfilesForAccount(accountId: string) {
    return this.userModel.deleteMany({ accountId }).exec();
  }

  async findAll(query: any = {}, currentUser?: any) {
    const { page = 1, limit = 20, search, roleId, isActive } = query;

    const filter: any = {};

    if (hasCompanyRecordAccess(currentUser)) {
      // no filter
    } else if (currentUser?.canViewHierarchy) {
      const subordinateIds = await this.getSubordinateIds(currentUser.userId);
      filter.$or = [
        { _id: new Types.ObjectId(currentUser.userId) },
        { reportingToUserId: new Types.ObjectId(currentUser.userId) },
        {
          _id: {
            $in: subordinateIds.map((id: string) => new Types.ObjectId(id)),
          },
        },
      ];
    } else if (currentUser) {
      filter.$or = [
        { _id: new Types.ObjectId(currentUser.userId) },
        { assignedTo: new Types.ObjectId(currentUser.userId) },
        { createdBy: new Types.ObjectId(currentUser.userId) },
      ];
    }

    if (search) {
      const accountIds =
        await this.identityService.findAccountIdsByEmail(search);
      const searchFilter = {
        $or: [
          { firstName: { $regex: literalSearch(search), $options: 'i' } },
          { lastName: { $regex: literalSearch(search), $options: 'i' } },
          ...(accountIds.length ? [{ accountId: { $in: accountIds } }] : []),
        ],
      };

      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, searchFilter];
        delete filter.$or;
      } else {
        filter.$or = searchFilter.$or;
      }
    }

    if (roleId) filter.roleId = new Types.ObjectId(roleId);
    if (isActive !== undefined)
      filter.isActive = isActive === 'true' || isActive === true;

    if (!currentUser?.permissions?.includes('*')) {
      filter.isSuperAdmin = { $ne: true };
    }

    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.userModel
        .find(filter)
        .populate('accountId', 'email status')
        .populate('roleId', 'name code permissions level canViewHierarchy')
        .populate('reportingToUserId', 'firstName lastName accountId')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean()
        .exec(),

      this.userModel.countDocuments(filter),
    ]);

    const membershipStatuses =
      await this.membershipsService.getMembershipStatuses(
        currentUser?.tenantId,
        items
          .map(
            (item: any) =>
              item.accountId?._id?.toString?.() || item.accountId?.toString?.(),
          )
          .filter(Boolean),
      );
    return {
      items: items.map((item: any) => ({
        ...this.toResponse(item),
        membershipStatus:
          membershipStatuses.get(
            item.accountId?._id?.toString?.() || item.accountId?.toString?.(),
          ) || null,
      })),
      meta: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getSubordinateIds(managerId: string): Promise<string[]> {
    const subordinateIds: string[] = [];
    const queue = [managerId];
    const visited = new Set<string>();

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      if (visited.has(currentId)) continue;
      visited.add(currentId);

      const directReports = await this.userModel
        .find({
          reportingToUserId: new Types.ObjectId(currentId),
          isActive: true,
        })
        .select('_id');

      for (const report of directReports) {
        const reportId = report._id.toString();
        if (!visited.has(reportId)) {
          subordinateIds.push(reportId);
          queue.push(reportId);
        }
      }
    }

    return subordinateIds;
  }

  async update(id: string, data: any, currentUser?: any) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid user ID format');
    }

    const targetUser = await this.userModel.findById(id);
    if (!targetUser) {
      throw new NotFoundException('User not found');
    }

    await this.assertUserAccess(id, currentUser);
    if (
      (data.roleId !== undefined || data.reportingToUserId !== undefined) &&
      !currentUser?.permissions?.includes(PERMISSIONS.ROLE_UPDATE)
    ) {
      throw new ForbiddenException(
        'Role update permission is required to change roles or reporting access',
      );
    }

    if (targetUser.isSuperAdmin && !currentUser?.isSuperAdmin) {
      throw new BadRequestException('Cannot modify super admin');
    }

    const allowedFields = [
      'firstName',
      'lastName',
      'phone',
      'roleId',
      'reportingToUserId',
      'isActive',
    ];
    const updateData: any = Object.fromEntries(
      Object.entries(data).filter(([key]) => allowedFields.includes(key)),
    );
    if (
      data.reportingToUserId &&
      (!Types.ObjectId.isValid(data.reportingToUserId) ||
        data.reportingToUserId === id ||
        !(await this.userModel.exists({
          _id: data.reportingToUserId,
          isActive: true,
        })))
    )
      throw new BadRequestException(
        'Reporting user must be active in this company',
      );
    if (currentUser?.tenantId && targetUser.accountId) {
      if (data.roleId !== undefined) {
        await this.membershipsService.assignRole(
          currentUser.tenantId,
          String((targetUser.accountId as any)._id || targetUser.accountId),
          data.roleId,
          currentUser,
        );
        delete updateData.roleId;
      }
      delete updateData.isSuperAdmin;
    }

    if (data.email !== undefined || data.password !== undefined) {
      throw new BadRequestException(
        'Sign-in email and password belong to the shared account. Use account security settings to change them.',
      );
    }

    if (data.roleId !== undefined && !currentUser?.tenantId) {
      if (data.roleId === null || data.roleId === '') {
        updateData.roleId = null;
      } else if (!Types.ObjectId.isValid(data.roleId)) {
        throw new BadRequestException('Invalid role ID format');
      } else {
        updateData.roleId = new Types.ObjectId(data.roleId);
      }
    }

    if (data.isSuperAdmin !== undefined && !currentUser?.isSuperAdmin) {
      delete updateData.isSuperAdmin;
    }

    const updated = await this.userModel
      .findByIdAndUpdate(id, updateData, {
        returnDocument: 'after',
        runValidators: true,
      })
      .populate('accountId', 'email status')
      .populate('roleId')
      .populate('reportingToUserId', 'firstName lastName accountId')
      .lean();

    return this.toResponse(updated);
  }

  async delete(id: string, currentUser?: any) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid user ID format');
    }

    const targetUser = await this.userModel.findById(id);
    if (!targetUser) {
      throw new NotFoundException('User not found');
    }

    await this.assertUserAccess(id, currentUser);

    if (targetUser.isSuperAdmin) {
      throw new BadRequestException('Cannot delete super admin');
    }

    await this.userModel.findByIdAndDelete(id);
  }

  private async assertUserAccess(id: string, currentUser: any) {
    if (!currentUser?.userId)
      throw new ForbiddenException('User context is required');
    if (hasCompanyRecordAccess(currentUser) || id === currentUser.userId)
      return;
    if (
      currentUser.canViewHierarchy &&
      (await this.getSubordinateIds(currentUser.userId)).includes(id)
    )
      return;
    throw new ForbiddenException('You do not have access to this user');
  }

  private toResponse(user: any) {
    const account =
      user.accountId && typeof user.accountId === 'object'
        ? user.accountId
        : null;
    return {
      _id: user._id?.toString?.() || user._id,
      accountId:
        account?._id?.toString?.() ||
        user.accountId?.toString?.() ||
        user.accountId,
      email: account?.email || user.email,
      accountStatus: account?.status,
      membershipStatus: undefined,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      isActive: user.isActive,
      isSuperAdmin: user.isSuperAdmin,
      roleId: user.roleId?._id ? user.roleId._id.toString() : user.roleId,
      permissions: user.roleId?.permissions || [],
      canViewHierarchy: user.roleId?.canViewHierarchy || false,
      roleName: user.roleId?.name || '',
      reportingToUserId: user.reportingToUserId?._id
        ? user.reportingToUserId._id.toString()
        : user.reportingToUserId,
      reportingToUser: user.reportingToUserId?._id
        ? {
            _id: user.reportingToUserId._id.toString(),
            firstName: user.reportingToUserId.firstName,
            lastName: user.reportingToUserId.lastName,
            email: user.reportingToUserId.accountId?.email,
            accountId:
              user.reportingToUserId.accountId?._id?.toString?.() ||
              user.reportingToUserId.accountId?.toString?.() ||
              user.reportingToUserId.accountId,
          }
        : null,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
