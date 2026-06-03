import {
  Controller, Post, Get, Param, Body, Headers, Query, HttpCode, UseGuards,
} from '@nestjs/common';
import { ApiKeyGuard } from '../common/guards/api-key.guard';
import { WalletService } from './wallet.service';
import { DepositDto } from './dto/deposit.dto';
import { WithdrawDto } from './dto/withdraw.dto';
import { BetDto } from './dto/bet.dto';
import { WinDto } from './dto/win.dto';
import { GetTransactionsDto } from './dto/get-transactions.dto';

@Controller('players')
@UseGuards(ApiKeyGuard)
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Post(':id/wallet/deposit')
  @HttpCode(200)
  deposit(
    @Param('id') playerId: string,
    @Body() dto: DepositDto,
    @Headers('x-idempotency-key') idempotencyKey: string,
  ) {
    return this.walletService.deposit(playerId, dto, idempotencyKey);
  }

  @Post(':id/wallet/withdraw')
  @HttpCode(200)
  withdraw(
    @Param('id') playerId: string,
    @Body() dto: WithdrawDto,
    @Headers('x-idempotency-key') idempotencyKey: string,
  ) {
    return this.walletService.withdraw(playerId, dto, idempotencyKey);
  }

  @Post(':id/wallet/bet')
  @HttpCode(200)
  bet(
    @Param('id') playerId: string,
    @Body() dto: BetDto,
    @Headers('x-idempotency-key') idempotencyKey: string,
  ) {
    return this.walletService.bet(playerId, dto, idempotencyKey);
  }

  @Post(':id/wallet/win')
  @HttpCode(200)
  win(
    @Param('id') playerId: string,
    @Body() dto: WinDto,
    @Headers('x-idempotency-key') idempotencyKey: string,
  ) {
    return this.walletService.win(playerId, dto, idempotencyKey);
  }

  @Get(':id/wallet/transactions')
  getTransactions(
    @Param('id') playerId: string,
    @Query() query: GetTransactionsDto,
  ) {
    return this.walletService.getTransactions(playerId, query);
  }
}
