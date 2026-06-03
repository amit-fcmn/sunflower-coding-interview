import { IsNumber, IsPositive, IsString, MinLength } from 'class-validator';

export class WinDto {
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'amount must have at most 2 decimal places' })
  @IsPositive()
  amount!: number;

  @IsString()
  @MinLength(1)
  currency!: string;

  @IsString()
  @MinLength(1)
  betTransactionId!: string;
}
