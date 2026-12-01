import {
  IsIn,
  IsMongoId,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class SaveOfficeDto {
  @IsString() @MaxLength(120) name: string;
  @IsString() @MaxLength(32) code: string;
  @IsOptional() @IsMongoId() parentOfficeId?: string | null;
  @IsOptional() @IsObject() address?: Record<string, string>;
  @IsOptional() @IsIn(['active', 'inactive']) status?: 'active' | 'inactive';
}
