import {
  IsString,
  IsOptional,
  IsEnum,
  IsMongoId,
  IsObject,
  MaxLength,
  MinLength,
} from 'class-validator';
import { NotificationType } from '../schemas/notification.schema';

export class CreateNotificationDto {
  @IsMongoId()
  userId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(160)
  title: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  message: string;

  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  redirectUrl?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}
