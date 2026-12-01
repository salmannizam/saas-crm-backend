import {
  IsEmail,
  IsMongoId,
  IsOptional,
  IsString,
  MinLength,
  MaxLength,
} from 'class-validator';
import { CreateTenantDto } from '../../tenants/dto/create-tenant.dto';

export class RequestPasswordResetDto {
  @IsEmail() email: string;
}
export class CompletePasswordResetDto {
  @IsString() token: string;
  @IsString() @MinLength(8) @MaxLength(72) password: string;
}
export class SelectTenantDto {
  @IsString() selectionToken: string;
  @IsMongoId() tenantId: string;
  @IsString() @IsOptional() invitationToken?: string;
}
export class SwitchTenantDto {
  @IsMongoId() tenantId: string;
}
export class VerifyEmailDto {
  @IsString() token: string;
}
export class ChangeAccountEmailDto {
  @IsEmail() email: string;
}
export class AcceptInvitationDto {
  @IsString() token: string;
}
export class CreateFirstCompanyDto extends CreateTenantDto {
  @IsString() onboardingToken: string;
}
