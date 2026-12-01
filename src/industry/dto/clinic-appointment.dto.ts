import {
  IsBoolean,
  Equals,
  IsDateString,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateClinicAppointmentDto {
  @IsMongoId() patientId: string;
  @IsMongoId() practitionerId: string;
  @IsDateString() startsAt: string;
  @IsDateString() endsAt: string;
  @IsString() @MaxLength(80) timeZone: string;
  @IsOptional() @IsDateString() followUpAt?: string;
}

export class RescheduleClinicAppointmentDto {
  @IsDateString() startsAt: string;
  @IsDateString() endsAt: string;
  @IsOptional() @IsString() @MaxLength(80) timeZone?: string;
}

export class UpdateClinicAppointmentStatusDto {
  @IsIn(['COMPLETED', 'CANCELLED', 'NO_SHOW']) status:
    | 'COMPLETED'
    | 'CANCELLED'
    | 'NO_SHOW';
}

export class ClinicAvailabilityDto {
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek: number;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  startTime: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  endTime: string;
  @IsString()
  @MaxLength(80)
  timeZone: string;
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
  @IsOptional()
  @IsMongoId()
  practitionerId?: string;
}

export class RepairAppointmentFollowUpDto {
  @IsDateString() expectedUpdatedAt: string;
  @Equals(true) confirm: boolean;
}
