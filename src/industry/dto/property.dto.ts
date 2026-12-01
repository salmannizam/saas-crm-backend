import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  Min,
} from 'class-validator';

export class CreatePropertyDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  title: string;
  @IsIn(['SALE', 'RENT']) listingType: 'SALE' | 'RENT';
  @IsNumber() @Min(0) price: number;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  propertyType: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  address: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  city: string;
  @IsOptional() @IsNumber() @Min(0) bedrooms?: number;
  @IsOptional() @IsNumber() @Min(0) bathrooms?: number;
  @IsOptional() @IsNumber() @Min(0) area?: number;
  @IsString() @Matches(/^[A-Za-z]{3}$/) currency: string;
  @IsOptional() @IsMongoId() ownerId?: string;
}

export class BuyerRequirementDto {
  @IsMongoId() customerId: string;
  @IsIn(['SALE', 'RENT']) listingType: 'SALE' | 'RENT';
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  city: string;
  @IsNumber() @Min(0) minPrice: number;
  @IsNumber() @Min(0) maxPrice: number;
  @IsString() @Matches(/^[A-Za-z]{3}$/) currency: string;
  @IsOptional() @IsNumber() @Min(0) bedrooms?: number;
  @IsOptional() @IsString() @MaxLength(120) propertyType?: string;
  @IsOptional() @IsMongoId() ownerId?: string;
}

export class SiteVisitDto {
  @IsMongoId() propertyId: string;
  @IsMongoId() customerId: string;
  @IsOptional() @IsMongoId() agentId?: string;
  @IsDateString() startsAt: string;
  @IsDateString() endsAt: string;
}

export class UpdatePropertyStatusDto {
  @IsIn(['AVAILABLE', 'UNDER_OFFER', 'SOLD', 'RENTED', 'WITHDRAWN'])
  status: string;
}

export class UpdateVisitStatusDto {
  @IsIn(['COMPLETED', 'CANCELLED', 'NO_SHOW']) status: string;
}

export class UpdatePropertyDto extends CreatePropertyDto {
  @IsDateString() expectedUpdatedAt: string;
}

export class UpdateBuyerRequirementDto extends BuyerRequirementDto {
  @IsDateString() expectedUpdatedAt: string;
}

export class RescheduleSiteVisitDto {
  @IsDateString() startsAt: string;
  @IsDateString() endsAt: string;
  @IsDateString() expectedUpdatedAt: string;
}
