import { IsISO4217CurrencyCode } from 'class-validator';
import {
  IsString,
  IsMongoId,
  IsOptional,
  IsNumber,
  IsEnum,
  IsDateString,
  Min,
} from 'class-validator';
import { InvoiceStatus } from '../schemas/invoice.schema';

export class CreateInvoiceDto {
  @IsOptional()
  @IsString()
  invoiceNumber?: string; // Auto-generated if not provided

  @IsMongoId()
  customerId: string;

  @IsOptional()
  @IsMongoId()
  quotationId?: string;

  @IsNumber()
  @Min(0)
  amount: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  paidAmount?: number;

  @IsOptional()
  @IsEnum(InvoiceStatus)
  status?: InvoiceStatus;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsString()
  @IsISO4217CurrencyCode()
  currency?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
