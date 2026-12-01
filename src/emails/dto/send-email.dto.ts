import { IsString, IsObject, IsOptional, IsEmail } from 'class-validator';

export class SendEmailDto {
  @IsString()
  templateCode: string;

  @IsEmail()
  to: string;

  @IsOptional()
  @IsObject()
  variables?: Record<string, any>;
}
