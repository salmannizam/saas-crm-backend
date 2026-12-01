import { IsString, IsEnum, IsOptional, IsBoolean } from 'class-validator';
import { EmailType } from '../schemas/email-template.schema';

export class CreateTemplateDto {
  @IsString()
  code: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsEnum(EmailType)
  type?: EmailType;

  @IsString()
  subject: string;

  @IsString()
  body: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
