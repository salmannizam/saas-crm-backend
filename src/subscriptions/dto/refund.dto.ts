import { IsInt, IsString, Min, MinLength, MaxLength } from 'class-validator';

export class RefundDto {
  @IsInt() @Min(1) amountMinorUnits: number;
  @IsString() @MinLength(8) @MaxLength(128) idempotencyKey: string;
}
