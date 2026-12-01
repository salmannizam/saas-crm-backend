import { IsString, IsMongoId } from 'class-validator';

export class CreateNoteDto {
  @IsString()
  content: string;

  @IsMongoId()
  entityId: string;

  @IsString()
  entityType: string; // LEAD, CUSTOMER, DEAL, TASK, CONTACT
}
