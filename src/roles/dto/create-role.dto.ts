import {
  IsArray,
  IsBoolean,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  IsIn,
} from 'class-validator';

export class CreateRoleDto {
  @IsString()
  name: string;

  @IsString()
  code: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsNumber()
  level: number;

  @IsOptional()
  @IsMongoId()
  reportsToRoleId?: string;

  @IsArray()
  permissions: string[];

  @IsOptional()
  @IsBoolean()
  canViewHierarchy?: boolean;

  @IsOptional()
  @IsBoolean()
  isSystemRole?: boolean;

  @IsOptional()
  @IsIn(['all', 'assigned'])
  officeScope?: 'all' | 'assigned';
}
