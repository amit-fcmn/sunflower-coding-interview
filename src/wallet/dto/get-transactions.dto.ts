import { IsString, MinLength, IsOptional, IsInt, Min, Max } from 'class-validator';

export class GetTransactionsDto {
  @IsString()
  @MinLength(1)
  currency!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}
