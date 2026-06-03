import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import { PrismaService } from '../prisma/prisma.service';
import { RedisWalletCache } from './redis-wallet-cache.service';
import { DepositDto } from './dto/deposit.dto';
import { WithdrawDto } from './dto/withdraw.dto';
import { BetDto } from './dto/bet.dto';
import { WinDto } from './dto/win.dto';
import { GetTransactionsDto } from './dto/get-transactions.dto';
import { InsufficientBalanceError } from './errors/insufficient-balance.error';
import { PlayerNotFoundError } from './errors/player-not-found.error';
import { WalletNotFoundError } from './errors/wallet-not-found.error';
import { BetNotFoundError } from './errors/bet-not-found.error';
import { BetAlreadySettledError } from './errors/bet-already-settled.error';
import { IdempotencyKeyReusedError } from './errors/idempotency-key-reused.error';

export interface MutationResult {
  transaction: { id: string; type: string; amount: string; status: string };
  balance: string;
}

export interface PaginatedTransactionsResult {
  transactions: Array<{ id: string; type: string; amount: string; status: string; createdAt: string }>;
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

// Shape of rows returned by raw FOR UPDATE query
interface WalletRow {
  id: string;
  balance: { toString(): string } | string;
}

// Minimal transaction client interface (subset of Prisma methods used inside $transaction)
interface TxClient {
  player: { findUnique(args: unknown): Promise<unknown> };
  wallet: { update(args: unknown): Promise<unknown> };
  transaction: {
    findUnique(args: unknown): Promise<unknown>;
    findFirst(args: unknown): Promise<unknown>;
    create(args: unknown): Promise<unknown>;
  };
  $queryRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<WalletRow[]>;
}

@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: RedisWalletCache,
  ) {}

  // ── Public API ──────────────────────────────────────────────────────────────

  async deposit(playerId: string, dto: DepositDto, idempotencyKey: string): Promise<MutationResult> {
    this.requireIdempotencyKey(idempotencyKey);
    const fp = this.fingerprint({ playerId, ...dto, type: 'DEPOSIT' });

    const replay = await this.checkIdempotency(idempotencyKey, fp);
    if (replay) return replay;

    return this.runMutation(async (tx) => {
      const { walletId, balance } = await this.lockWallet(tx, playerId, dto.currency);
      const amount = new Decimal(dto.amount);
      const newBalance = balance.plus(amount);

      const txn = await this.commitMutation(tx, {
        walletId, type: 'DEPOSIT', amount, newBalance, idempotencyKey, fp,
      });

      await this.cache.setBalance(playerId, dto.currency, newBalance.toFixed(2));
      return this.formatResult(txn, newBalance);
    });
  }

  async withdraw(playerId: string, dto: WithdrawDto, idempotencyKey: string): Promise<MutationResult> {
    this.requireIdempotencyKey(idempotencyKey);
    const fp = this.fingerprint({ playerId, ...dto, type: 'WITHDRAWAL' });

    const replay = await this.checkIdempotency(idempotencyKey, fp);
    if (replay) return replay;

    return this.runMutation(async (tx) => {
      const { walletId, balance } = await this.lockWallet(tx, playerId, dto.currency);
      const amount = new Decimal(dto.amount);

      if (balance.lessThan(amount)) throw new InsufficientBalanceError();

      const newBalance = balance.minus(amount);

      const txn = await this.commitMutation(tx, {
        walletId, type: 'WITHDRAWAL', amount, newBalance, idempotencyKey, fp,
      });

      await this.cache.setBalance(playerId, dto.currency, newBalance.toFixed(2));
      return this.formatResult(txn, newBalance);
    });
  }

  async bet(playerId: string, dto: BetDto, idempotencyKey: string): Promise<MutationResult> {
    this.requireIdempotencyKey(idempotencyKey);
    const fp = this.fingerprint({ playerId, ...dto, type: 'BET' });

    const replay = await this.checkIdempotency(idempotencyKey, fp);
    if (replay) return replay;

    return this.runMutation(async (tx) => {
      const { walletId, balance } = await this.lockWallet(tx, playerId, dto.currency);
      const amount = new Decimal(dto.amount);

      if (balance.lessThan(amount)) throw new InsufficientBalanceError();

      const newBalance = balance.minus(amount);

      const txn = await this.commitMutation(tx, {
        walletId, type: 'BET', amount, newBalance, idempotencyKey, fp,
        metadata: { gameId: dto.gameId },
      });

      await this.cache.setBalance(playerId, dto.currency, newBalance.toFixed(2));
      return this.formatResult(txn, newBalance);
    });
  }

  async win(playerId: string, dto: WinDto, idempotencyKey: string): Promise<MutationResult> {
    this.requireIdempotencyKey(idempotencyKey);
    const fp = this.fingerprint({ playerId, ...dto, type: 'WIN' });

    const replay = await this.checkIdempotency(idempotencyKey, fp);
    if (replay) return replay;

    return this.runMutation(async (tx) => {
      const { walletId, balance } = await this.lockWallet(tx, playerId, dto.currency);

      // Verify the referenced bet is valid and belongs to this wallet
      const bet = await tx.transaction.findUnique({ where: { id: dto.betTransactionId } }) as {
        id: string; type: string; walletId: string; status: string;
      } | null;

      if (!bet || bet.type !== 'BET' || bet.walletId !== walletId || bet.status !== 'COMPLETED') {
        throw new BetNotFoundError(dto.betTransactionId);
      }

      // Ensure this bet has not already been settled
      const existingWin = await tx.transaction.findFirst({
        where: { referenceId: bet.id, type: 'WIN' },
      });
      if (existingWin) throw new BetAlreadySettledError(dto.betTransactionId);

      const amount = new Decimal(dto.amount);
      const newBalance = balance.plus(amount);

      const txn = await this.commitMutation(tx, {
        walletId, type: 'WIN', amount, newBalance, idempotencyKey, fp,
        referenceId: bet.id,
      });

      await this.cache.setBalance(playerId, dto.currency, newBalance.toFixed(2));
      return this.formatResult(txn, newBalance);
    });
  }

  async getTransactions(
    playerId: string,
    dto: GetTransactionsDto,
  ): Promise<PaginatedTransactionsResult> {
    const player = await this.prisma.player.findUnique({ where: { id: playerId } });
    if (!player) throw new PlayerNotFoundError(playerId);

    const wallet = await this.prisma.wallet.findFirst({ where: { playerId, currency: dto.currency } });
    if (!wallet) throw new WalletNotFoundError(dto.currency);

    const { page, limit } = dto;
    const skip = (page - 1) * limit;

    const [transactions, total] = await Promise.all([
      this.prisma.transaction.findMany({
        where: { walletId: wallet.id },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.transaction.count({ where: { walletId: wallet.id } }),
    ]);

    return {
      transactions: transactions.map((t) => ({
        id: t.id,
        type: t.type,
        amount: new Decimal(t.amount.toString()).toFixed(2),
        status: t.status,
        createdAt: t.createdAt.toISOString(),
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // ── Private helpers ─────────────────────────────────────────────────────────

  private requireIdempotencyKey(key: string): void {
    if (!key) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        message: 'X-Idempotency-Key header is required',
      });
    }
  }

  fingerprint(payload: Record<string, unknown>): string {
    const normalized = JSON.stringify(
      Object.fromEntries(Object.entries(payload).sort(([a], [b]) => a.localeCompare(b))),
    );
    return createHash('sha256').update(normalized).digest('hex');
  }

  private async checkIdempotency(key: string, fp: string): Promise<MutationResult | null> {
    const existing = await this.prisma.transaction.findUnique({ where: { idempotencyKey: key } });
    if (!existing) return null;

    if (existing.requestFingerprint !== fp) throw new IdempotencyKeyReusedError();

    return {
      transaction: {
        id: existing.id,
        type: existing.type,
        amount: new Decimal(existing.amount.toString()).toFixed(2),
        status: existing.status,
      },
      balance: new Decimal(existing.balanceAfter.toString()).toFixed(2),
    };
  }

  private async runMutation<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction((tx) => fn(tx as unknown as TxClient));
    } catch (err) {
      // P2002 on idempotencyKey unique constraint = concurrent identical requests
      // The first one won; re-fetch and replay its result.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002' &&
        (err.meta?.target as string[] | undefined)?.includes('idempotencyKey')
      ) {
        this.logger.warn('Idempotency P2002 race — replaying stored result');
        throw new IdempotencyKeyReusedError(); // caller should re-fetch; surface as conflict for safety
      }
      throw err;
    }
  }

  private async lockWallet(
    tx: TxClient,
    playerId: string,
    currency: string,
  ): Promise<{ walletId: string; balance: Decimal }> {
    const player = await tx.player.findUnique({ where: { id: playerId } });
    if (!player) throw new PlayerNotFoundError(playerId);

    const rows = await tx.$queryRaw`
      SELECT id, balance FROM "Wallet"
      WHERE "playerId" = ${playerId} AND currency = ${currency}
      FOR UPDATE
    `;

    if (rows.length === 0) throw new WalletNotFoundError(currency);

    return { walletId: rows[0].id, balance: new Decimal(rows[0].balance.toString()) };
  }

  private async commitMutation(
    tx: TxClient,
    opts: {
      walletId: string;
      type: string;
      amount: Decimal;
      newBalance: Decimal;
      idempotencyKey: string;
      fp: string;
      referenceId?: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<unknown> {
    await tx.wallet.update({
      where: { id: opts.walletId },
      data: { balance: opts.newBalance.toFixed(2) },
    });

    return tx.transaction.create({
      data: {
        walletId: opts.walletId,
        type: opts.type,
        amount: opts.amount.toFixed(2),
        balanceAfter: opts.newBalance.toFixed(2),
        idempotencyKey: opts.idempotencyKey,
        requestFingerprint: opts.fp,
        status: 'COMPLETED',
        referenceId: opts.referenceId,
        metadata: opts.metadata,
      },
    });
  }

  private formatResult(txn: unknown, balance: Decimal): MutationResult {
    const t = txn as {
      id: string;
      type: string;
      amount: { toString(): string } | string;
      status: string;
    };
    return {
      transaction: {
        id: t.id,
        type: t.type,
        amount: new Decimal(t.amount.toString()).toFixed(2),
        status: t.status,
      },
      balance: balance.toFixed(2),
    };
  }
}
