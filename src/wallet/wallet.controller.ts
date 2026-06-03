import { Controller, Post, Get, Param, Body, Headers, Query, HttpCode, HttpException, HttpStatus, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '../common/guards/api-key.guard';
import { DepositDto } from './dto/deposit.dto';
import { WithdrawDto } from './dto/withdraw.dto';
import { BetDto } from './dto/bet.dto';
import { WinDto } from './dto/win.dto';
import { GetTransactionsDto } from './dto/get-transactions.dto';

@Controller('players')
@UseGuards(ApiKeyGuard)
export class WalletController {
  // TODO: Implement deposit endpoint
  // POST /players/:id/wallet/deposit
  // Headers: X-Idempotency-Key
  // Body: { amount: number, currency: string }
  // Response: { transaction: { id, type, amount, status }, balance: string }
  @Post(':id/wallet/deposit')
  @HttpCode(200)
  async deposit(
    @Param('id') playerId: string,
    @Body() dto: DepositDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    throw new HttpException(
      { error: 'NOT_IMPLEMENTED', message: 'Deposit endpoint not yet implemented' },
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  // TODO: Implement withdraw endpoint
  // POST /players/:id/wallet/withdraw
  // Headers: X-Idempotency-Key
  // Body: { amount: number, currency: string }
  // Response: { transaction: { id, type, amount, status }, balance: string }
  // Error: 400 INSUFFICIENT_BALANCE
  @Post(':id/wallet/withdraw')
  @HttpCode(200)
  async withdraw(
    @Param('id') playerId: string,
    @Body() dto: WithdrawDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    throw new HttpException(
      { error: 'NOT_IMPLEMENTED', message: 'Withdraw endpoint not yet implemented' },
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  // TODO: Implement bet endpoint
  // POST /players/:id/wallet/bet
  // Headers: X-Idempotency-Key
  // Body: { amount: number, currency: string, gameId: string }
  // Response: { transaction: { id, type, amount, status }, balance: string }
  // Error: 400 INSUFFICIENT_BALANCE
  @Post(':id/wallet/bet')
  @HttpCode(200)
  async bet(
    @Param('id') playerId: string,
    @Body() dto: BetDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    throw new HttpException(
      { error: 'NOT_IMPLEMENTED', message: 'Bet endpoint not yet implemented' },
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  // TODO: Implement win endpoint
  // POST /players/:id/wallet/win
  // Headers: X-Idempotency-Key
  // Body: { amount: number, currency: string, betTransactionId: string }
  // Response: { transaction: { id, type, amount, status }, balance: string }
  // Error: 404 BET_NOT_FOUND, 400 BET_ALREADY_SETTLED
  @Post(':id/wallet/win')
  @HttpCode(200)
  async win(
    @Param('id') playerId: string,
    @Body() dto: WinDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    throw new HttpException(
      { error: 'NOT_IMPLEMENTED', message: 'Win endpoint not yet implemented' },
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  // TODO: Implement transaction history endpoint
  // GET /players/:id/wallet/transactions?currency=SC&page=1&limit=20
  // Response: { transactions: [...], pagination: { page, limit, total, totalPages } }
  @Get(':id/wallet/transactions')
  async getTransactions(
    @Param('id') playerId: string,
    @Query() query: GetTransactionsDto,
  ) {
    throw new HttpException(
      { error: 'NOT_IMPLEMENTED', message: 'Transaction history endpoint not yet implemented' },
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  // BONUS: Implement rollback endpoint
  // POST /players/:id/wallet/rollback/:transactionId
  // Headers: X-Idempotency-Key
  // Response: { transaction: { id, type, amount, status }, balance: string }
  // Error: 400 ALREADY_ROLLED_BACK, 404 TRANSACTION_NOT_FOUND
  @Post(':id/wallet/rollback/:transactionId')
  @HttpCode(200)
  async rollback(
    @Param('id') playerId: string,
    @Param('transactionId') transactionId: string,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    throw new HttpException(
      { error: 'NOT_IMPLEMENTED', message: 'Rollback endpoint not yet implemented' },
      HttpStatus.NOT_IMPLEMENTED,
    );
  }
}
