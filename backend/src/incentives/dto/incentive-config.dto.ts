import {
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class IncentiveTierDto {
  @IsString()
  @IsOptional()
  id?: string;

  @IsString()
  label: string;

  @IsNumber()
  @Min(0)
  minSales: number;

  @IsNumber()
  @Min(0)
  rewardAmount: number;
}

export class UpdateIncentiveConfigDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => IncentiveTierDto)
  incentiveTiers: IncentiveTierDto[];

  @IsEnum(['HIGHEST_TIER', 'CUMULATIVE'])
  @IsOptional()
  incentiveMode?: 'HIGHEST_TIER' | 'CUMULATIVE';
}
