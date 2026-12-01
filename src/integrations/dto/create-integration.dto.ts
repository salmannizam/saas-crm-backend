import {
  IsString,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsMongoId,
  IsObject,
} from 'class-validator';
import {
  IntegrationProvider,
  LeadAssignmentMode,
} from '../schemas/integration.schema';

export class CreateIntegrationDto {
  @IsString()
  name: string;

  @IsEnum(IntegrationProvider)
  provider: IntegrationProvider;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsObject()
  credentials?: Record<string, any>;

  @IsOptional()
  @IsEnum(LeadAssignmentMode)
  assignmentMode?: LeadAssignmentMode;

  @IsOptional()
  @IsMongoId()
  assignedUserId?: string;

  @IsOptional()
  @IsMongoId()
  assignedRoleId?: string;

  @IsOptional()
  @IsObject()
  settings?: Record<string, any>;
}
