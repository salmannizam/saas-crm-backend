import {
  IsString,
  IsOptional,
  IsEnum,
  IsMongoId,
  IsDateString,
} from 'class-validator';
import { FollowUpStatus } from '../schemas/follow-up.schema';

export class CreateFollowUpDto {
  @IsString()
  title: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsDateString()
  followUpDate: string;

  @IsOptional()
  @IsEnum(FollowUpStatus)
  status?: FollowUpStatus;

  @IsOptional()
  @IsMongoId()
  assignedTo?: string;

  @IsMongoId()
  entityId: string;

  @IsString()
  entityType: string; // LEAD, CUSTOMER, DEAL, TASK, CONTACT
}
