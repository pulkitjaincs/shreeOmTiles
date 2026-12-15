import {
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Min,
} from 'class-validator';
import { PaymentMode } from '@prisma/client';

export class RecordIncentivePayoutDto {
  @IsString()
  salesmanId: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}$/, { message: 'month must be in YYYY-MM format' })
  month: string;

  @IsNumber()
  @Min(0)
  tierReward: number;

  @IsNumber()
  @Min(0)
  itemReward: number;

  @IsNumber()
  @Min(0.01)
  totalAmount: number;

  @IsNumber()
  @Min(0)
  @IsOptional()
  netSalesSnapshot?: number;

  @IsNumber()
  @Min(0)
  @IsOptional()
  invoiceCountSnapshot?: number;

  @IsEnum(PaymentMode)
  @IsOptional()
  paidMode?: PaymentMode;

  @IsBoolean()
  @IsOptional()
  recordExpense?: boolean;

  @IsString()
  @IsOptional()
  notes?: string;
}
