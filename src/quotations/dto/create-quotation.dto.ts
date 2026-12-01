import { IsISO4217CurrencyCode } from 'class-validator';
import {
  IsString,
  IsMongoId,
  IsOptional,
  IsNumber,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
  ValidateNested,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

class QuotationItemDto {
  @IsOptional() @IsMongoId() catalogItemId?: string;
  @IsOptional() @IsString() catalogUpdatedAt?: string;

  @IsString()
  name: string;

  @IsNumber()
  @Min(1)
  quantity: number;

  @IsNumber()
  @Min(0)
  price: number;
}

export class CreateQuotationDto {
  @IsOptional()
  @IsString()
  quotationNumber?: string; // Auto-generated if not provided

  @IsMongoId()
  customerId: string;

  @IsOptional()
  @IsMongoId()
  dealId?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuotationItemDto)
  items: QuotationItemDto[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  tax?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  discount?: number;

  @IsOptional()
  @IsString()
  @IsISO4217CurrencyCode()
  currency?: string;

  @IsOptional()
  @IsString()
  validUntil?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
