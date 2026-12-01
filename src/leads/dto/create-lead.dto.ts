import {
  IsEmail,
  IsString,
  IsOptional,
  IsMongoId,
  MaxLength,
  MinLength,
  ValidateIf,
  IsObject,
} from 'class-validator';
export class CreateLeadDto {
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsOptional()
  @ValidateIf((_object, value) => value !== '')
  @IsEmail()
  email?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsString() @MaxLength(200) company?: string;
  @IsOptional() @IsMongoId() assignedTo?: string;
  @IsOptional() @IsString() @MaxLength(200) source?: string;
  @IsOptional() @IsString() @MaxLength(10000) notes?: string;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}
