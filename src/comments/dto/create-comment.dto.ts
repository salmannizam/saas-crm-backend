import { IsString, IsMongoId, IsOptional } from 'class-validator';

export class CreateCommentDto {
  @IsString()
  content: string;

  @IsMongoId()
  entityId: string;

  @IsString()
  entityType: string; // LEAD, CUSTOMER, DEAL, TASK, CONTACT, FOLLOWUP

  @IsOptional()
  @IsMongoId()
  parentId?: string; // For threaded replies
}
