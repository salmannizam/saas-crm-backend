import { validate } from 'class-validator';
import { Types } from 'mongoose';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { defaultWorkspaceCustomization } from '../customization/workspace-customization';

jest.mock('bcrypt', () => ({
  hash: jest.fn(async () => 'test-password-hash'),
}));

export const registrationPayload = () => ({
  email: 'new@example.test',
  password: 'test-password-long',
  firstName: 'New',
  companyName: 'My Company',
  companySlug: 'my-company',
});

export function registrationFixture() {
  const accountId = new Types.ObjectId();
  const identity = {
    findByEmail: jest.fn(async () => null),
    createAccount: jest.fn(async () => ({ _id: accountId })),
    recordSecurityEvent: jest.fn(async () => undefined),
    deleteAccount: jest.fn(async () => undefined),
  };
  const users = {
    createInitialProfile: jest.fn(async () => ({ firstName: 'New' })),
    deleteProfilesForAccount: jest.fn(async () => undefined),
  };
  const memberships = {
    assertInvitationForRegistration: jest.fn(async () => undefined),
  };
  const tenants = { create: jest.fn(async () => ({ success: true })) };
  const service = new AuthService(
    {} as any,
    {} as any,
    users as any,
    identity as any,
    memberships as any,
    tenants as any,
    {} as any,
    {} as any,
  );
  return { service, accountId, identity, users, memberships, tenants };
}

describe('registration business presets', () => {
  it.each(['general', 'sales', 'real_estate', 'clinic'] as const)(
    'passes the %s preset to company initialization',
    async (businessType) => {
      const fixture = registrationFixture();
      await fixture.service.registerAccount({
        ...registrationPayload(),
        businessType,
      });
      expect(fixture.tenants.create).toHaveBeenCalledWith(
        { name: 'My Company', slug: 'my-company', businessType },
        String(fixture.accountId),
      );
      expect(defaultWorkspaceCustomization(businessType).businessType).toBe(
        businessType,
      );
      expect(fixture.users.createInitialProfile).toHaveBeenCalledWith(
        String(fixture.accountId),
        expect.objectContaining({ isSuperAdmin: false }),
      );
    },
  );
  it('defaults older requests to General CRM', async () => {
    const fixture = registrationFixture();
    await fixture.service.registerAccount(registrationPayload());
    expect(fixture.tenants.create).toHaveBeenCalledWith(
      expect.objectContaining({ businessType: 'general' }),
      String(fixture.accountId),
    );
  });
  it('does not create or change a company for invited accounts', async () => {
    const fixture = registrationFixture();
    const invitationToken = 'a'.repeat(64);
    await fixture.service.registerAccount({
      ...registrationPayload(),
      invitationToken,
      businessType: 'clinic',
    });
    expect(
      fixture.memberships.assertInvitationForRegistration,
    ).toHaveBeenCalledWith(invitationToken, 'new@example.test');
    expect(fixture.tenants.create).not.toHaveBeenCalled();
  });
  it('keeps existing cleanup when company initialization fails', async () => {
    const fixture = registrationFixture();
    fixture.tenants.create.mockRejectedValueOnce(
      new Error('Company initialization failed'),
    );
    await expect(
      fixture.service.registerAccount({
        ...registrationPayload(),
        businessType: 'clinic',
      }),
    ).rejects.toThrow('Company initialization failed');
    expect(fixture.users.deleteProfilesForAccount).toHaveBeenCalledWith(
      String(fixture.accountId),
    );
    expect(fixture.identity.deleteAccount).toHaveBeenCalledWith(
      String(fixture.accountId),
    );
  });
  it.each(['general', 'sales', 'real_estate', 'clinic'])(
    'accepts the %s value in the actual DTO',
    async (businessType) => {
      expect(
        await validate(
          Object.assign(new RegisterDto(), registrationPayload(), {
            businessType,
          }),
        ),
      ).toHaveLength(0);
    },
  );
  it.each(['doctor', 'CLINIC', '', 123, {}, ['clinic']])(
    'rejects unsupported/malformed business type %j',
    async (businessType) => {
      const errors = await validate(
        Object.assign(new RegisterDto(), registrationPayload(), {
          businessType,
        }),
      );
      expect(errors.some((error) => error.property === 'businessType')).toBe(
        true,
      );
    },
  );
});
