import { BadRequestException } from '@nestjs/common';

export function requireContactDetails(data: {
  email?: string;
  phone?: string;
}) {
  if (!data.email?.trim() && !data.phone?.trim()) {
    throw new BadRequestException('Enter an email address or phone number');
  }
}
