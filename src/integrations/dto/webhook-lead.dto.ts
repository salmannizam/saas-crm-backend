import { IsString, IsOptional, IsEmail, IsObject } from 'class-validator';

export class WebhookLeadDto {
  @IsString()
  name: string;

  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  company?: string;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsObject()
  extraData?: Record<string, any>;
}
