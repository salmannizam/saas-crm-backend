import { PLAN_BUSINESS_TYPES, PlanBusinessType } from '../catalog.constants';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  MaxLength,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

class PlanEntitlementDto {
  @IsString() key: string;
  @IsIn(['feature', 'limit', 'usage']) type: 'feature' | 'limit' | 'usage';
  @IsDefined()
  value: boolean | number;
}

class TrialPolicyDto {
  @IsBoolean() enabled: boolean;
  @IsInt() @Min(0) @Max(365) days: number;
}

export class CreatePlanDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(PLAN_BUSINESS_TYPES, { each: true })
  eligibleBusinessTypes: PlanBusinessType[];
  @IsString() @MaxLength(32) productCode: string;
  @IsString() @MaxLength(32) code: string;
  @IsString() @MaxLength(120) name: string;
  @IsInt() @Min(1) version: number;
  @IsIn(['monthly', 'yearly', 'one_time']) billingInterval:
    | 'monthly'
    | 'yearly'
    | 'one_time';
  @IsString() currency: string;
  @IsInt() @Min(0) priceMinorUnits: number;
  @IsDefined()
  @ValidateNested()
  @Type(() => TrialPolicyDto)
  trialPolicy: TrialPolicyDto;
  @IsArray()
  @ArrayUnique((item: PlanEntitlementDto) => item.key)
  @ValidateNested({ each: true })
  @Type(() => PlanEntitlementDto)
  entitlements: PlanEntitlementDto[];
  @IsOptional() @IsMongoId() supersedesPlanId?: string;
}
