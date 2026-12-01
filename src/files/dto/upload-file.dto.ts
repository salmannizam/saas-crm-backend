import { IsMongoId, IsEnum } from 'class-validator';

export enum FileEntityType {
  LEAD = 'LEAD',
  CUSTOMER = 'CUSTOMER',
  DEAL = 'DEAL',
  TASK = 'TASK',
  CONTACT = 'CONTACT',
  USER = 'USER',
  NOTE = 'NOTE',
  FOLLOWUP = 'FOLLOWUP',
}

export class UploadFileDto {
  @IsEnum(FileEntityType)
  entityType: FileEntityType;

  @IsMongoId()
  entityId: string;
}
