import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
import { Schema } from 'mongoose';

export class CommunicationPreferencesDto {
  @IsIn(['unknown', 'allowed', 'blocked']) email: string;
  @IsIn(['unknown', 'allowed', 'blocked']) sms: string;
  @IsIn(['unknown', 'allowed', 'blocked']) whatsapp: string;
  @IsIn(['unknown', 'allowed', 'blocked']) phone: string;
  @IsIn(['unknown', 'granted', 'denied']) marketingConsent: string;
  @IsOptional() @IsString() @MaxLength(250) source?: string;
}

export const communicationPreferenceSchema = new Schema(
  {
    email: {
      type: String,
      enum: ['unknown', 'allowed', 'blocked'],
      default: 'unknown',
    },
    sms: {
      type: String,
      enum: ['unknown', 'allowed', 'blocked'],
      default: 'unknown',
    },
    whatsapp: {
      type: String,
      enum: ['unknown', 'allowed', 'blocked'],
      default: 'unknown',
    },
    phone: {
      type: String,
      enum: ['unknown', 'allowed', 'blocked'],
      default: 'unknown',
    },
    marketingConsent: {
      type: String,
      enum: ['unknown', 'granted', 'denied'],
      default: 'unknown',
    },
    source: { type: String, maxlength: 250 },
    updatedAt: Date,
    updatedBy: String,
  },
  { _id: false },
);

export function recordPreferences(input: any, actorId?: string) {
  if (input === null)
    throw new BadRequestException('Communication preferences cannot be null');
  if (input === undefined) return undefined;
  const source = input.source?.trim();
  if (input.marketingConsent === 'granted' && !source)
    throw new BadRequestException(
      'Record the consent source before granting marketing consent',
    );
  return {
    email: input.email,
    sms: input.sms,
    whatsapp: input.whatsapp,
    phone: input.phone,
    marketingConsent: input.marketingConsent,
    source,
    updatedAt: new Date(),
    updatedBy: actorId,
  };
}

/** Merging identities never creates consent; any opt-out survives. */
export function mergePreferences(
  records: any[],
  actorId: string,
  entityLabel = 'Customer',
) {
  if (!records.some((record) => record.communicationPreferences))
    return undefined;
  const values = records.map((record) => record.communicationPreferences || {});
  return {
    ...Object.fromEntries(
      ['email', 'sms', 'whatsapp', 'phone'].map((channel) => [
        channel,
        values.some((value) => value[channel] === 'blocked')
          ? 'blocked'
          : 'unknown',
      ]),
    ),
    marketingConsent: values.some(
      (value) => value.marketingConsent === 'denied',
    )
      ? 'denied'
      : 'unknown',
    source: `${entityLabel} merge: review consent before promotional delivery`,
    updatedAt: new Date(),
    updatedBy: actorId,
  };
}

export function preferencesAfterIdentityChange(
  data: any,
  previous: any,
  actorId: string,
) {
  if (data.communicationPreferences !== undefined)
    return recordPreferences(data.communicationPreferences, actorId);
  const emailChanged =
    data.email !== undefined &&
    String(data.email || '')
      .trim()
      .toLowerCase() !==
      String(previous.email || '')
        .trim()
        .toLowerCase();
  const phoneChanged =
    data.phone !== undefined &&
    String(data.phone || '').replace(/\D/g, '') !==
      String(previous.phone || '').replace(/\D/g, '');
  if (!emailChanged && !phoneChanged) return undefined;
  const old = previous.communicationPreferences || {};
  const state = (key: string, changed: boolean) =>
    old[key] === 'blocked'
      ? 'blocked'
      : changed
        ? 'unknown'
        : old[key] || 'unknown';
  return recordPreferences(
    {
      email: state('email', emailChanged),
      sms: state('sms', phoneChanged),
      whatsapp: state('whatsapp', phoneChanged),
      phone: state('phone', phoneChanged),
      marketingConsent: 'unknown',
      source: 'Recipient details changed: consent needs review',
    },
    actorId,
  );
}
