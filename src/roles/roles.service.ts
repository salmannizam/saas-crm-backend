import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { Tenant } from '../tenants/schemas/tenant.schema';
import { User } from '../users/schemas/user.schema';
import { Membership } from '../memberships/schemas/membership.schema';
import { tenantWrite } from '../common/tenancy/tenant-write';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Role, RoleDocument } from './schemas/role.schema';
import { getTenantContext } from '../common/tenancy/tenant-context';
import { PERMISSIONS } from '../common/constants/permissions';
import { TenantEvent } from '../tenants/schemas/tenant-event.schema';

const PERMISSION_SET = new Set(Object.values(PERMISSIONS));
const BUILTIN_ROLES = [
  {
    name: 'Tenant Admin',
    code: 'TENANT_ADMIN',
    description: 'Manage this company and its CRM workspace',
    level: 0,
    officeScope: 'all',
    canViewHierarchy: true,
    permissions: [...PERMISSION_SET],
  },
  {
    name: 'Manager',
    code: 'MANAGER',
    description: 'Manage team activity and CRM records',
    level: 1,
    officeScope: 'assigned',
    canViewHierarchy: true,
    permissions: [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.LEAD_VIEW,
      PERMISSIONS.LEAD_CREATE,
      PERMISSIONS.LEAD_UPDATE,
      PERMISSIONS.CUSTOMER_VIEW,
      PERMISSIONS.CONTACT_VIEW,
      PERMISSIONS.DEAL_VIEW,
      PERMISSIONS.DEAL_CREATE,
      PERMISSIONS.DEAL_UPDATE,
      PERMISSIONS.TASK_VIEW,
      PERMISSIONS.TASK_CREATE,
      PERMISSIONS.TASK_UPDATE,
      PERMISSIONS.FOLLOWUP_VIEW,
      PERMISSIONS.ACTIVITY_VIEW,
      PERMISSIONS.REPORT_VIEW,
      PERMISSIONS.APPOINTMENT_VIEW,
      PERMISSIONS.APPOINTMENT_CREATE,
      PERMISSIONS.APPOINTMENT_UPDATE,
      PERMISSIONS.PROPERTY_VIEW,
      PERMISSIONS.PROPERTY_CREATE,
      PERMISSIONS.PROPERTY_UPDATE,
      PERMISSIONS.SITE_VISIT_VIEW,
      PERMISSIONS.SITE_VISIT_CREATE,
      PERMISSIONS.SITE_VISIT_UPDATE,
    ],
  },
  {
    name: 'Member',
    code: 'MEMBER',
    description: 'Work with assigned CRM records',
    level: 2,
    officeScope: 'assigned',
    canViewHierarchy: false,
    permissions: [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.LEAD_VIEW,
      PERMISSIONS.LEAD_CREATE,
      PERMISSIONS.LEAD_UPDATE,
      PERMISSIONS.CUSTOMER_VIEW,
      PERMISSIONS.CONTACT_VIEW,
      PERMISSIONS.DEAL_VIEW,
      PERMISSIONS.TASK_VIEW,
      PERMISSIONS.TASK_CREATE,
      PERMISSIONS.TASK_UPDATE,
      PERMISSIONS.FOLLOWUP_VIEW,
      PERMISSIONS.ACTIVITY_VIEW,
      PERMISSIONS.APPOINTMENT_VIEW,
      PERMISSIONS.APPOINTMENT_CREATE,
      PERMISSIONS.APPOINTMENT_UPDATE,
      PERMISSIONS.PROPERTY_VIEW,
      PERMISSIONS.PROPERTY_CREATE,
      PERMISSIONS.PROPERTY_UPDATE,
      PERMISSIONS.SITE_VISIT_VIEW,
      PERMISSIONS.SITE_VISIT_CREATE,
      PERMISSIONS.SITE_VISIT_UPDATE,
    ],
  },
];

@Injectable()
export class RolesService {
  constructor(
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
    @InjectModel(TenantEvent.name)
    private readonly tenantEventModel: Model<TenantEvent>,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Membership.name)
    private readonly memberships: Model<Membership>,
    private readonly audits: AuditLogsService,
  ) {}

  async initializeTenantRoles(tenantId: string) {
    const context = getTenantContext();
    if (!context || context.tenantId !== tenantId)
      throw new BadRequestException('Company context is required');
    for (const role of BUILTIN_ROLES) {
      const { permissions, ...roleDefaults } = role;
      await this.roleModel.updateOne(
        { code: role.code },
        {
          $setOnInsert: { ...roleDefaults, isSystemRole: true, isActive: true },
          $addToSet: { permissions: { $each: permissions } },
        },
        { upsert: true, setDefaultsOnInsert: true },
      );
    }
    return this.roleModel
      .find({ code: { $in: BUILTIN_ROLES.map((role) => role.code) } })
      .lean()
      .exec();
  }

  async getBuiltinRoleId(code: string) {
    const role = await this.roleModel
      .findOne({ code: code.toUpperCase(), isSystemRole: true })
      .select('_id')
      .lean()
      .exec();
    if (!role) throw new NotFoundException('Company role is unavailable');
    return role._id;
  }

  async createRole(data: any, actor: any) {
    this.assertGrant(data, actor);
    return tenantWrite(this.tenants, this.requireTenant(), async () => {
      const result = await this.createRoleRecord(data, actor.accountId);
      await this.auditRole(actor, 'CREATE', result.id, undefined, result);
      return result;
    });
  }

  async update(roleId: string, data: any, actor: any) {
    this.assertGrant(data, actor);
    return tenantWrite(this.tenants, this.requireTenant(), async () => {
      const before = await this.findById(roleId);
      this.assertGrant(before, actor);
      const result = await this.updateRecord(roleId, data, actor.accountId);
      await this.auditRole(actor, 'UPDATE', roleId, before, result);
      return result;
    });
  }

  async delete(roleId: string, actor: any) {
    return tenantWrite(this.tenants, this.requireTenant(), async () => {
      const before = await this.findById(roleId);
      this.assertGrant(before, actor);
      if (
        await this.memberships.exists({
          tenantId: this.requireTenant(),
          roleId,
          status: { $in: ['active', 'invited', 'suspended'] },
        })
      )
        throw new ConflictException(
          'Reassign company memberships using this role before deleting it',
        );
      if (await this.users.exists({ roleId, isActive: true }))
        throw new ConflictException(
          'Reassign users using this role before deleting it',
        );
      await this.deleteRecord(roleId, actor.accountId);
      await this.auditRole(actor, 'DELETE', roleId, before, undefined);
    });
  }

  private assertGrant(role: any, actor: any) {
    if (!actor?.userId || !Array.isArray(actor.permissions))
      throw new ForbiddenException(
        'An authenticated company actor is required',
      );
    if (
      (role.permissions || []).some(
        (permission: string) => !actor.permissions.includes(permission),
      )
    )
      throw new ForbiddenException(
        'You cannot manage a role with permissions you do not hold',
      );
    if (role.canViewHierarchy && !actor.canViewHierarchy)
      throw new ForbiddenException(
        'You cannot grant team visibility you do not hold',
      );
    if (role.officeScope === 'all' && getTenantContext()?.allOffices !== true)
      throw new ForbiddenException('You cannot grant access to all offices');
  }

  private async auditRole(
    actor: any,
    action: string,
    roleId: string,
    before: any,
    after: any,
  ) {
    const project = (value: any) =>
      value
        ? {
            code: value.code,
            permissions: value.permissions,
            level: value.level,
            canViewHierarchy: value.canViewHierarchy,
            officeScope: value.officeScope,
            isActive: value.isActive,
            reportsToRoleId: value.reportsToRoleId?.id || value.reportsToRoleId,
          }
        : undefined;
    await this.audits.create({
      userId: new Types.ObjectId(actor.userId),
      action,
      module: 'ROLES',
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      entityType: 'Role',
      entityId: new Types.ObjectId(roleId),
      before: project(before),
      after: project(after),
      metadata: { valuesRedacted: true },
    });
  }

  private async createRoleRecord(data: any, actorAccountId?: string) {
    const tenantId = this.requireTenant();
    const code = this.normalizeCode(data.code);
    this.validatePermissions(data.permissions);
    if (await this.roleModel.exists({ tenantId, code }))
      throw new ConflictException('Role code already exists in this company');
    const reportsToRoleId = await this.validateParent(
      data.reportsToRoleId,
      tenantId,
    );
    const created = await this.roleModel.create({
      ...data,
      code,
      reportsToRoleId,
      officeScope: data.officeScope || 'assigned',
      isSystemRole: false,
      permissions: data.permissions,
    });
    await this.recordRoleEvent(
      tenantId,
      actorAccountId,
      'role_created',
      created,
    );
    return this.toResponse(created);
  }

  async findAll(page = 1, limit = 10, search?: string) {
    this.requireTenant();
    const filter: any = {};
    if (search)
      filter.$or = [
        { name: { $regex: literalSearch(search), $options: 'i' } },
        { code: { $regex: literalSearch(search), $options: 'i' } },
      ];
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.roleModel
        .find(filter)
        .populate('reportsToRoleId')
        .sort({ level: 1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.roleModel.countDocuments(filter),
    ]);
    return {
      items: items.map((item: any) => this.toResponse(item)),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async findById(roleId: string) {
    this.requireTenant();
    if (!Types.ObjectId.isValid(roleId))
      throw new BadRequestException('Invalid role ID format');
    const role = await this.roleModel
      .findById(roleId)
      .populate('reportsToRoleId')
      .lean();
    if (!role) throw new NotFoundException('Role not found in this company');
    return this.toResponse(role);
  }

  private async updateRecord(
    roleId: string,
    data: any,
    actorAccountId?: string,
  ) {
    const tenantId = this.requireTenant();
    if (!Types.ObjectId.isValid(roleId))
      throw new BadRequestException('Invalid role ID format');
    const role = await this.roleModel.findById(roleId).exec();
    if (!role) throw new NotFoundException('Role not found in this company');
    if (role.isSystemRole)
      throw new BadRequestException('Built-in roles cannot be edited');
    const updateData: any = { ...data };
    delete updateData.isSystemRole;
    if (data.code !== undefined)
      updateData.code = this.normalizeCode(data.code);
    if (data.permissions !== undefined)
      this.validatePermissions(data.permissions);
    if (
      data.officeScope !== undefined &&
      !['all', 'assigned'].includes(data.officeScope)
    )
      throw new BadRequestException('Invalid office scope');
    if (data.reportsToRoleId !== undefined)
      updateData.reportsToRoleId = await this.validateParent(
        data.reportsToRoleId,
        tenantId,
        roleId,
      );
    if (
      updateData.code &&
      (await this.roleModel.exists({
        _id: { $ne: roleId },
        code: updateData.code,
      }))
    )
      throw new ConflictException('Role code already exists in this company');
    Object.assign(role, updateData);
    await role.save();
    await this.recordRoleEvent(tenantId, actorAccountId, 'role_updated', role);
    return this.toResponse(
      await this.roleModel.findById(roleId).populate('reportsToRoleId').lean(),
    );
  }

  private async deleteRecord(roleId: string, actorAccountId?: string) {
    const tenantId = this.requireTenant();
    if (!Types.ObjectId.isValid(roleId))
      throw new BadRequestException('Invalid role ID format');
    const role = await this.roleModel.findById(roleId).exec();
    if (!role) throw new NotFoundException('Role not found in this company');
    if (role.isSystemRole)
      throw new BadRequestException('Built-in roles cannot be deleted');
    if (await this.roleModel.exists({ reportsToRoleId: role._id }))
      throw new BadRequestException(
        'Reassign roles that report to this role first',
      );
    await this.roleModel.deleteOne({ _id: role._id });
    await this.recordRoleEvent(tenantId, actorAccountId, 'role_deleted', role);
  }

  private requireTenant() {
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId) throw new BadRequestException('Company context is required');
    return tenantId;
  }
  private async recordRoleEvent(
    tenantId: string,
    actorAccountId: string | undefined,
    action: string,
    role: any,
  ) {
    if (!actorAccountId || !Types.ObjectId.isValid(actorAccountId)) return;
    await this.tenantEventModel.create({
      tenantId: new Types.ObjectId(tenantId),
      accountId: new Types.ObjectId(actorAccountId),
      action,
      details: { roleId: String(role._id), roleCode: role.code },
    });
  }
  private normalizeCode(code: string) {
    if (typeof code !== 'string' || !/^[a-z0-9_-]+$/i.test(code.trim()))
      throw new BadRequestException(
        'Role code may contain only letters, numbers, underscores, and hyphens',
      );
    return code.trim().toUpperCase();
  }
  private validatePermissions(permissions: unknown) {
    if (
      !Array.isArray(permissions) ||
      permissions.some(
        (permission) =>
          typeof permission !== 'string' || !PERMISSION_SET.has(permission),
      )
    )
      throw new BadRequestException(
        'One or more permissions are unavailable for this company',
      );
  }
  private async validateParent(
    parentId: string | null | undefined,
    tenantId: string,
    roleId?: string,
  ) {
    if (!parentId) return null;
    if (!Types.ObjectId.isValid(parentId) || parentId === roleId)
      throw new BadRequestException('Invalid reporting role');
    if (!(await this.roleModel.exists({ _id: parentId, tenantId })))
      throw new BadRequestException(
        'Reporting role must belong to this company',
      );
    const seen = new Set<string>(roleId ? [roleId] : []);
    let current: string | undefined = parentId;
    while (current) {
      if (seen.has(current) || seen.size >= 100)
        throw new BadRequestException('Reporting roles cannot form a cycle');
      seen.add(current);
      const parent = await this.roleModel
        .findById(current)
        .select('reportsToRoleId')
        .lean();
      current = parent?.reportsToRoleId
        ? String(parent.reportsToRoleId)
        : undefined;
    }
    return new Types.ObjectId(parentId);
  }
  private toResponse(role: any) {
    return {
      id: role._id?.toString?.() || role._id,
      name: role.name,
      code: role.code,
      description: role.description,
      level: role.level,
      sortOrder: role.sortOrder,
      color: role.color,
      permissions: role.permissions,
      canViewHierarchy: role.canViewHierarchy,
      officeScope: role.officeScope || 'assigned',
      isSystemRole: role.isSystemRole,
      isActive: role.isActive,
      reportsToRoleId: role.reportsToRoleId?._id
        ? this.toResponse(role.reportsToRoleId)
        : role.reportsToRoleId,
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
    };
  }
}
