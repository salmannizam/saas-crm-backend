import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { Model, Types } from 'mongoose';
import { Account, AccountDocument } from '../identity/schemas/account.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { MembershipsService } from '../memberships/memberships.service';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { TenantsService } from '../tenants/tenants.service';
import { PlatformStaff } from './schemas/platform.schema';

@Injectable()
export class PlatformAdminSeed {
  private readonly logger = new Logger(PlatformAdminSeed.name);

  constructor(
    private readonly config: ConfigService,
    @InjectModel(Account.name)
    private readonly accounts: Model<AccountDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Tenant.name)
    private readonly tenantModel: Model<TenantDocument>,
    @InjectModel(PlatformStaff.name)
    private readonly staff: Model<PlatformStaff>,
    private readonly tenants: TenantsService,
    private readonly memberships: MembershipsService,
  ) {}

  async ensureInitialAdmin() {
    const existingAdmin = await this.staff
      .findOne({ role: 'platform_admin' })
      .select('_id accountId active')
      .lean()
      .exec();
    if (existingAdmin) {
      if (existingAdmin.active) {
        const accountId = existingAdmin.accountId.toString();
        await this.ensureCrmProfile(accountId);
        await this.ensureOperationsCompany(accountId);
      }
      this.logger.log(
        existingAdmin.active
          ? 'Platform administrator is already provisioned'
          : 'Initial platform administrator is inactive; automatic reseeding was skipped',
      );
      return;
    }

    const email = this.config
      .get<string>('PLATFORM_ADMIN_EMAIL')
      ?.trim()
      .toLowerCase();
    const password = this.config.get<string>('PLATFORM_ADMIN_PASSWORD');
    if (!email || !password) {
      if (this.config.get<string>('NODE_ENV') === 'production') {
        throw new Error(
          'Set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD to bootstrap the initial platform administrator',
        );
      }
      this.logger.warn(
        'Initial platform admin was not seeded; set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD',
      );
      return;
    }
    if (
      Buffer.byteLength(password, 'utf8') < 16 ||
      Buffer.byteLength(password, 'utf8') > 72
    ) {
      throw new Error(
        'PLATFORM_ADMIN_PASSWORD must contain 16 to 72 UTF-8 bytes',
      );
    }

    let account = await this.accounts
      .findOne({ email })
      .select('+passwordHash')
      .exec();
    if (account) {
      if (
        account.status !== 'active' ||
        !account.emailVerified ||
        !(await bcrypt.compare(password, account.passwordHash))
      ) {
        throw new Error(
          'The configured platform admin account must be active, email-verified, and match PLATFORM_ADMIN_PASSWORD',
        );
      }
    } else {
      account = await this.accounts.create({
        email,
        passwordHash: await bcrypt.hash(password, 12),
        status: 'active',
        emailVerified: true,
      });
    }

    await this.ensureCrmProfile(account._id.toString());
    await this.ensureOperationsCompany(account._id.toString());
    await this.staff
      .updateOne(
        { accountId: account._id },
        { $set: { role: 'platform_admin', active: true } },
        { upsert: true, runValidators: true },
      )
      .exec();
    this.logger.log(`Initial platform administrator provisioned for ${email}`);
  }

  private async ensureCrmProfile(accountId: string) {
    const hasCrmProfile = await this.users.exists({
      accountId: new Types.ObjectId(accountId),
    });
    if (hasCrmProfile) return;
    await this.users.create({
      accountId: new Types.ObjectId(accountId),
      firstName:
        this.config.get<string>('PLATFORM_ADMIN_FIRST_NAME')?.trim() ||
        'Platform',
      lastName:
        this.config.get<string>('PLATFORM_ADMIN_LAST_NAME')?.trim() || 'Admin',
      isActive: true,
      isSuperAdmin: false,
    });
  }

  private async ensureOperationsCompany(accountId: string) {
    const ownerAccountId = new Types.ObjectId(accountId);
    const previouslyOwnedCompanies = await this.tenantModel
      .find({ ownerAccountId })
      .select('_id status')
      .lean()
      .exec();

    if (!previouslyOwnedCompanies.length) {
      const slug = `platform-${accountId.slice(-8)}`;
      await this.tenants.create(
        { name: 'Platform Operations', slug },
        accountId,
      );
    }

    // Repair active companies left partially initialized by earlier bootstraps.
    // Do not recreate an archived/suspended operations company on every restart.
    for (const company of previouslyOwnedCompanies.filter(
      (item: any) => item.status === 'active',
    )) {
      await this.memberships.createOwnerMembership(
        company._id.toString(),
        accountId,
      );
    }
  }
}
