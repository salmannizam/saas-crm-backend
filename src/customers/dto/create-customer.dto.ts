import { IsString, MaxLength, MinLength } from 'class-validator';
import { OmitType } from '@nestjs/mapped-types';
import { UpdateCustomerDto } from './update-customer.dto';
export class CreateCustomerDto extends OmitType(UpdateCustomerDto, [
  'name',
] as const) {
  @IsString() @MinLength(1) @MaxLength(200) name: string;
}
