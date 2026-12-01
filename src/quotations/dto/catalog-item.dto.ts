import { Transform } from 'class-transformer';
import {
  IsString,
  IsIn,
  IsISO4217CurrencyCode,
  IsNumber,
  IsBoolean,
  IsOptional,
  Min,
  Max,
  MinLength,
  MaxLength,
  Matches,
  IsDateString,
} from 'class-validator';
export class CreateCatalogItemDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z0-9_-]+$/)
  @MaxLength(60)
  sku: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;
  @IsIn(['product', 'service']) kind: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  unit: string;
  @IsISO4217CurrencyCode() currency: string;
  @IsNumber({ maxDecimalPlaces: 4 }) @Min(0) @Max(1000000000) price: number;
  @IsBoolean() isActive: boolean;
}
export class UpdateCatalogItemDto extends CreateCatalogItemDto {
  @IsDateString() expectedUpdatedAt: string;
}
