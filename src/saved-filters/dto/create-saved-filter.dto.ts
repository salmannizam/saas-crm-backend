import {
  IsString,
  IsObject,
  IsBoolean,
  IsOptional,
  IsEnum,
  IsNumber,
} from 'class-validator';
import { MODULES } from '../../common/constants/modules';

export class CreateSavedFilterDto {
  @IsString()
  name: string;

  @IsEnum(MODULES)
  module: string;

  @IsObject()
  filters: Record<string, any>;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
