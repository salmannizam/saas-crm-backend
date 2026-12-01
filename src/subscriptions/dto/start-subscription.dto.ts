import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsMongoId,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

class BillingAddressDto {
  @IsOptional() @IsString() @MaxLength(160) line1?: string;
  @IsOptional() @IsString() @MaxLength(160) line2?: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @MaxLength(100) region?: string;
  @IsOptional() @IsString() @MaxLength(24) postalCode?: string;
  @IsOptional() @IsString() @MaxLength(2) country?: string;
}

export class BillingContactDto {
  @IsString() @MaxLength(120) name: string;
  @IsEmail() @MaxLength(254) email: string;
  @IsOptional() @IsString() @MaxLength(32) phone?: string;
  @IsOptional()
  @ValidateNested()
  @Type(() => BillingAddressDto)
  address?: BillingAddressDto;
  @IsOptional() @IsString() @MaxLength(64) taxId?: string;
}

export class StartSubscriptionDto {
  @IsMongoId() planId: string;
  @ValidateNested()
  @Type(() => BillingContactDto)
  billingContact: BillingContactDto;
}

export class ChangeSubscriptionPlanDto {
  @IsMongoId() planId: string;
  @IsOptional() @IsIn(['immediate', 'period_end']) effective?:
    | 'immediate'
    | 'period_end';
}
