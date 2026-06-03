import { IsNumber, IsPositive, IsString, MinLength } from 'class-validator';

export class WithdrawDto {
  @IsNumber()
  @IsPositive()
  amount!: number;

  @IsString()
  @MinLength(1)
  currency!: string;
}
