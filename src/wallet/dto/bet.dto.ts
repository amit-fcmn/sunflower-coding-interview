import { IsNumber, IsPositive, IsString, MinLength } from 'class-validator';

export class BetDto {
  @IsNumber()
  @IsPositive()
  amount!: number;

  @IsString()
  @MinLength(1)
  currency!: string;

  @IsString()
  @MinLength(1)
  gameId!: string;
}
