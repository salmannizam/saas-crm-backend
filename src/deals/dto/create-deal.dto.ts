import { IsISO4217CurrencyCode } from 'class-validator';
import {
  IsString,
  IsNumber,
  IsOptional,
  IsMongoId,
  Min,
  Max,
  IsDateString,
  IsObject,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateDealDto {
  @IsString()
  title: string;

  @IsMongoId()
  customerId: string;

  @IsOptional()
  @IsMongoId()
  ownerId?: string; // If not provided, defaults to current user

  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(/^[A-Z][A-Z0-9_]*$/)
  stage?: string;

  @IsOptional()
  @IsObject()
  customFields?: Record<string, unknown>;

  @IsOptional()
  @IsNumber()
  @Min(0)
  value?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  probability?: number;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  lostReason?: string;

  @IsOptional()
  @IsMongoId()
  sourceLeadId?: string;

  @IsOptional()
  @IsString()
  @IsISO4217CurrencyCode()
  currency?: string;

  @IsOptional()
  @IsDateString()
  expectedCloseDate?: string;
}
