import { IsNumber, IsPositive, IsString, MinLength } from 'class-validator';

export class WinDto {
  @IsNumber()
  @IsPositive()
  amount!: number;

  @IsString()
  @MinLength(1)
  currency!: string;

  @IsString()
  @MinLength(1)
  betTransactionId!: string;
}
