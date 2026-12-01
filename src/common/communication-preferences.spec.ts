import {
  recordPreferences,
  mergePreferences,
  preferencesAfterIdentityChange,
} from './communication-preferences';
import { CommunicationPreferencesDto } from './communication-preferences';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

const preference = {
  email: 'allowed',
  sms: 'unknown',
  whatsapp: 'unknown',
  phone: 'blocked',
  marketingConsent: 'granted',
  source: 'Form reference 123',
};
describe('Communication preferences', () => {
  it('requires evidence for granted consent and rejects null', () => {
    expect(() =>
      recordPreferences({ ...preference, source: ' ' }, 'actor'),
    ).toThrow('source');
    expect(() => recordPreferences(null, 'actor')).toThrow('null');
  });
  it('stamps the actor/time on the server and ignores forged metadata', () => {
    expect(
      recordPreferences(
        { ...preference, updatedBy: 'forged', updatedAt: 'old' },
        'actor',
      ),
    ).toMatchObject({ updatedBy: 'actor', updatedAt: expect.any(Date) });
  });
  it('validates channels, marketing consent and unknown fields', async () => {
    expect(
      await validate(plainToInstance(CommunicationPreferencesDto, preference), {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).toHaveLength(0);
    expect(
      (
        await validate(
          plainToInstance(CommunicationPreferencesDto, {
            ...preference,
            sms: 'yes',
            updatedBy: 'forged',
          }),
          { whitelist: true, forbidNonWhitelisted: true },
        )
      ).length,
    ).toBeGreaterThan(0);
  });
  it('never creates consent by merging and keeps every opt-out', () => {
    const result = mergePreferences(
      [
        { communicationPreferences: preference },
        {
          communicationPreferences: {
            email: 'blocked',
            marketingConsent: 'denied',
          },
        },
      ],
      'actor',
    );
    expect(result).toMatchObject({
      email: 'blocked',
      phone: 'blocked',
      marketingConsent: 'denied',
    });
    expect(
      mergePreferences([{ communicationPreferences: preference }], 'actor'),
    ).toMatchObject({ email: 'unknown', marketingConsent: 'unknown' });
  });
  it('does not copy consent to a different email address or phone', () => {
    const result = preferencesAfterIdentityChange(
      { email: 'new@example.test' },
      { email: 'old@example.test', communicationPreferences: preference },
      'actor',
    );
    expect(result).toMatchObject({
      email: 'unknown',
      phone: 'blocked',
      marketingConsent: 'unknown',
    });
  });
  it('does not alter preferences on unrelated edits or case-only email changes', () => {
    expect(
      preferencesAfterIdentityChange(
        { name: 'New name' },
        { communicationPreferences: preference },
        'actor',
      ),
    ).toBeUndefined();
    expect(
      preferencesAfterIdentityChange(
        { email: 'OLD@example.test' },
        { email: 'old@example.test', communicationPreferences: preference },
        'actor',
      ),
    ).toBeUndefined();
  });
});
