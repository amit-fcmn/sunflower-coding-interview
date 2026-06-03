import { ExceptionFilter, Catch, ArgumentsHost, HttpStatus, Logger } from '@nestjs/common';
import { InsufficientBalanceError } from '../errors/insufficient-balance.error';
import { PlayerNotFoundError } from '../errors/player-not-found.error';
import { WalletNotFoundError } from '../errors/wallet-not-found.error';
import { BetNotFoundError } from '../errors/bet-not-found.error';
import { BetAlreadySettledError } from '../errors/bet-already-settled.error';
import { IdempotencyKeyReusedError } from '../errors/idempotency-key-reused.error';

@Catch(
  InsufficientBalanceError,
  PlayerNotFoundError,
  WalletNotFoundError,
  BetNotFoundError,
  BetAlreadySettledError,
  IdempotencyKeyReusedError,
)
export class WalletExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(WalletExceptionFilter.name);

  catch(exception: Error, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<{ status(code: number): { json(body: unknown): void } }>();
    const { status, error } = this.mapError(exception);

    this.logger.warn(`${exception.name}: ${exception.message}`);

    response.status(status).json({ error, message: exception.message });
  }

  private mapError(err: Error): { status: number; error: string } {
    if (err instanceof InsufficientBalanceError) {
      return { status: HttpStatus.BAD_REQUEST, error: 'INSUFFICIENT_BALANCE' };
    }
    if (err instanceof PlayerNotFoundError) {
      return { status: HttpStatus.NOT_FOUND, error: 'PLAYER_NOT_FOUND' };
    }
    if (err instanceof WalletNotFoundError) {
      return { status: HttpStatus.NOT_FOUND, error: 'WALLET_NOT_FOUND' };
    }
    if (err instanceof BetNotFoundError) {
      return { status: HttpStatus.NOT_FOUND, error: 'BET_NOT_FOUND' };
    }
    if (err instanceof BetAlreadySettledError) {
      return { status: HttpStatus.BAD_REQUEST, error: 'BET_ALREADY_SETTLED' };
    }
    if (err instanceof IdempotencyKeyReusedError) {
      return { status: HttpStatus.CONFLICT, error: 'IDEMPOTENCY_KEY_REUSED' };
    }
    return { status: HttpStatus.INTERNAL_SERVER_ERROR, error: 'INTERNAL_ERROR' };
  }
}
