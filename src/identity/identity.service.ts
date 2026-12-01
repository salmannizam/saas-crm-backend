import { securityLimit } from '../common/security/abuse-protection.service';
import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Session, SessionDocument } from './schemas/session.schema';
import { Account, AccountDocument } from './schemas/account.schema';
import { IdentityProvider } from './identity-provider';
import { AccountSecurityEvent } from './schemas/security-event.schema';
import { createHmac } from 'crypto';

@Injectable()
export class IdentityService implements IdentityProvider {
  constructor(
    @InjectModel(Account.name)
    private readonly accountModel: Model<AccountDocument>,
    @InjectModel(Session.name)
    private readonly sessionModel: Model<SessionDocument>,
    @InjectModel(AccountSecurityEvent.name)
    private readonly securityEventModel: Model<AccountSecurityEvent>,
  ) {}

  createSession(data: Partial<Session>) {
    return this.sessionModel.create(data);
  }
  findSessionByRefreshHash(hash: string) {
    return this.sessionModel
      .findOne({
        refreshTokenHash: hash,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      })
      .select('+refreshTokenHash')
      .exec();
  }
  async isSessionActive(sessionId: string, accountId: string) {
    return !!(await this.sessionModel.exists({
      _id: sessionId,
      accountId,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    }));
  }
  async revokeSession(sessionId: string, replacedBySessionId?: string) {
    await this.sessionModel
      .updateOne(
        { _id: sessionId, revokedAt: null },
        {
          $set: {
            revokedAt: new Date(),
            ...(replacedBySessionId ? { replacedBySessionId } : {}),
          },
        },
      )
      .exec();
  }
  async rotateSession(sessionId: string, replacedBySessionId: string) {
    const result = await this.sessionModel
      .updateOne(
        { _id: sessionId, revokedAt: null, expiresAt: { $gt: new Date() } },
        { $set: { revokedAt: new Date(), replacedBySessionId } },
      )
      .exec();
    return result.modifiedCount === 1;
  }
  async revokeAccountSessions(accountId: string) {
    await this.sessionModel
      .updateMany(
        { accountId, revokedAt: null },
        { $set: { revokedAt: new Date() } },
      )
      .exec();
  }
  async revokeOtherSessions(accountId: string, currentSessionId: string) {
    const result = await this.sessionModel
      .updateMany(
        { accountId, _id: { $ne: currentSessionId }, revokedAt: null },
        { $set: { revokedAt: new Date() } },
      )
      .exec();
    return { success: true, data: { revokedCount: result.modifiedCount } };
  }

  findByEmail(email: string, includePasswordHash = false) {
    const query = this.accountModel.findOne({
      email: email.trim().toLowerCase(),
    });
    return (includePasswordHash ? query.select('+passwordHash') : query).exec();
  }

  findById(accountId: string) {
    return this.accountModel.findById(accountId).exec();
  }

  async countAccounts() {
    return this.accountModel.countDocuments();
  }
  async recordSecurityEvent(data: {
    accountId?: string;
    action: string;
    outcome: 'success' | 'failure' | 'requested';
    email?: string;
    ip?: string;
    userAgent?: string;
    details?: Record<string, unknown>;
  }) {
    const secret =
      process.env.SECURITY_LOG_HASH_SECRET ||
      process.env.JWT_ACCESS_SECRET ||
      'development-security-log-salt';
    const hash = (value?: string) =>
      value
        ? createHmac('sha256', secret).update(value).digest('hex')
        : undefined;
    return this.securityEventModel.create({
      ...(data.accountId && Types.ObjectId.isValid(data.accountId)
        ? { accountId: new Types.ObjectId(data.accountId) }
        : {}),
      action: data.action,
      outcome: data.outcome,
      ...(data.email && {
        identifierHash: hash(data.email.trim().toLowerCase()),
      }),
      ...(data.ip && {
        ipHash: hash(data.ip),
        ipAddress: data.ip.slice(0, 64),
      }),
      expiresAt: new Date(
        Date.now() +
          securityLimit('SECURITY_LOG_RETENTION_DAYS', 90) * 86400000,
      ),
      ...(data.userAgent && { userAgent: data.userAgent.slice(0, 512) }),
      details: data.details,
    });
  }
  async markLogin(accountId: string) {
    return this.accountModel
      .updateOne({ _id: accountId }, { $set: { lastLoginAt: new Date() } })
      .exec();
  }
  async deleteAccount(accountId: string) {
    return this.accountModel.deleteOne({ _id: accountId }).exec();
  }

  async findAccountIdsByEmail(search: string) {
    const accounts = await this.accountModel
      .find({
        email: {
          $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
          $options: 'i',
        },
      })
      .select('_id')
      .lean()
      .exec();
    return accounts.map((account: any) => account._id);
  }

  createAccount(data: { email: string; passwordHash: string }) {
    return this.accountModel.create({
      email: data.email.trim().toLowerCase(),
      passwordHash: data.passwordHash,
    });
  }

  async storePasswordReset(
    accountId: string,
    tokenHash: string,
    expiresAt: Date,
  ) {
    return this.accountModel
      .updateOne(
        { _id: accountId },
        {
          $set: {
            passwordResetTokenHash: tokenHash,
            passwordResetExpiresAt: expiresAt,
          },
        },
      )
      .exec();
  }
  findPasswordReset(tokenHash: string) {
    return this.accountModel
      .findOne({
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { $gt: new Date() },
        status: 'active',
      })
      .select('+passwordHash')
      .exec();
  }
  async completePasswordReset(
    accountId: string,
    tokenHash: string,
    passwordHash: string,
  ) {
    const result = await this.accountModel
      .updateOne(
        {
          _id: accountId,
          status: 'active',
          passwordResetTokenHash: tokenHash,
          passwordResetExpiresAt: { $gt: new Date() },
        },
        {
          $set: {
            passwordHash,
            passwordResetTokenHash: null,
            passwordResetExpiresAt: null,
          },
        },
      )
      .exec();
    if (result.modifiedCount !== 1) return false;
    await this.revokeAccountSessions(accountId);
    return true;
  }
  async storeEmailVerification(
    accountId: string,
    tokenHash: string,
    expiresAt: Date,
  ) {
    return this.accountModel
      .updateOne(
        { _id: accountId },
        {
          $set: {
            emailVerificationTokenHash: tokenHash,
            emailVerificationExpiresAt: expiresAt,
          },
        },
      )
      .exec();
  }
  async verifyEmail(tokenHash: string) {
    const result = await this.accountModel
      .updateOne(
        {
          emailVerificationTokenHash: tokenHash,
          emailVerificationExpiresAt: { $gt: new Date() },
          emailVerified: false,
        },
        {
          $set: {
            emailVerified: true,
            emailVerificationTokenHash: null,
            emailVerificationExpiresAt: null,
          },
        },
      )
      .exec();
    return result.modifiedCount === 1;
  }

  async prepareEmailChange(
    accountId: string,
    email: string,
    tokenHash: string,
    expiresAt: Date,
  ) {
    const normalized = email.trim().toLowerCase();
    if (
      await this.accountModel.exists({
        email: normalized,
        _id: { $ne: accountId },
      })
    )
      throw new ConflictException('Email already exists');
    await this.accountModel
      .updateOne(
        { _id: accountId, status: 'active' },
        {
          $set: {
            pendingEmail: normalized,
            emailChangeTokenHash: tokenHash,
            emailChangeExpiresAt: expiresAt,
          },
        },
      )
      .exec();
  }

  async completeEmailChange(tokenHash: string) {
    const account = await this.accountModel
      .findOne({
        emailChangeTokenHash: tokenHash,
        emailChangeExpiresAt: { $gt: new Date() },
        status: 'active',
      })
      .exec();
    if (!account?.pendingEmail) return null;
    try {
      const updated = await this.accountModel
        .findOneAndUpdate(
          {
            _id: account._id,
            emailChangeTokenHash: tokenHash,
            emailChangeExpiresAt: { $gt: new Date() },
          },
          {
            $set: {
              email: account.pendingEmail,
              emailVerified: true,
              pendingEmail: null,
              emailChangeTokenHash: null,
              emailChangeExpiresAt: null,
            },
          },
          { returnDocument: 'after', runValidators: true },
        )
        .exec();
      if (updated) await this.revokeAccountSessions(account._id.toString());
      return updated;
    } catch (error) {
      if ((error as any)?.code === 11000)
        throw new ConflictException('Email already exists');
      throw error;
    }
  }
}
