import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsMongoId,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
  Matches,
} from 'class-validator';
import { OmitType } from '@nestjs/mapped-types';
import { TaskStatus } from '../../tasks/schemas/task.schema';
import { FollowUpStatus } from '../../follow-ups/schemas/follow-up.schema';

import { QuotationStatus } from '../../quotations/schemas/quotation.schema';
import { CreateNotificationDto } from '../../notifications/dto/create-notification.dto';
export class TaskStatusDto {
  @IsEnum(TaskStatus) status: TaskStatus;
}
export class FollowUpStatusDto {
  @IsEnum(FollowUpStatus) status: FollowUpStatus;
}
export class LeadStatusDto {
  @IsString() @MaxLength(40) @Matches(/^[A-Z][A-Z0-9_]*$/) status: string;
}
export class DealStageDto {
  @IsString() @MaxLength(40) @Matches(/^[A-Z][A-Z0-9_]*$/) stage: string;
}
export class QuotationStatusDto {
  @IsEnum(QuotationStatus) status: QuotationStatus;
}
export class AssignLeadDto {
  @IsMongoId() userId: string;
}
export class RecordPaymentDto {
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0.01)
  amount: number;
}
export class AssignOfficesDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsMongoId({ each: true })
  officeIds: string[];
  @IsBoolean() allOffices: boolean;
}
export class CancelSubscriptionDto {
  @IsOptional() @IsBoolean() atPeriodEnd?: boolean;
}
export class ModulesDto {
  @IsObject() modules: Record<string, boolean>;
}
class NotificationDataDto extends OmitType(CreateNotificationDto, [
  'userId',
] as const) {}
export class BulkNotificationDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsMongoId({ each: true })
  userIds: string[];
  @IsObject()
  @ValidateNested()
  @Type(() => NotificationDataDto)
  data: NotificationDataDto;
}
export class TenantStatusDto {
  @IsIn(['active', 'suspended', 'archived']) status:
    | 'active'
    | 'suspended'
    | 'archived';
}
export class ProductStatusDto {
  @IsIn(['available', 'coming_soon', 'disabled']) status:
    | 'available'
    | 'coming_soon'
    | 'disabled';
}
export class ActiveStatusDto {
  @IsIn(['active', 'suspended']) status: 'active' | 'suspended';
}
export class SupportSessionDto {
  @IsMongoId() tenantId: string;
  @IsString() @MaxLength(500) reason: string;
}
export class EmulateTenantDto {
  @IsMongoId() tenantId: string;
  @IsString() @MaxLength(500) reason: string;
}
export class PlatformStaffDto {
  @IsMongoId() accountId: string;
  @IsIn(['platform_admin', 'support_agent', 'billing_admin']) role:
    | 'platform_admin'
    | 'support_agent'
    | 'billing_admin';
}
