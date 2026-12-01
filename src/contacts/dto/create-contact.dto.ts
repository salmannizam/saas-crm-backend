import { Type } from 'class-transformer';
import { ValidateNested } from 'class-validator';
import { CommunicationPreferencesDto } from '../../common/communication-preferences';
import {
  IsString,
  IsEmail,
  IsOptional,
  IsBoolean,
  IsMongoId,
  IsObject,
} from 'class-validator';

export class CreateContactDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => CommunicationPreferencesDto)
  communicationPreferences?: CommunicationPreferencesDto;

  @IsString()
  firstName: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  designation?: string;

  @IsMongoId()
  customerId: string;

  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;

  @IsOptional()
  @IsObject()
  customFields?: Record<string, unknown>;
}
