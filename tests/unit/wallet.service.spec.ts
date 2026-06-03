import 'reflect-metadata';
import { WalletService } from '../../src/wallet/wallet.service';
import { InsufficientBalanceError } from '../../src/wallet/errors/insufficient-balance.error';
import { PlayerNotFoundError } from '../../src/wallet/errors/player-not-found.error';
import { WalletNotFoundError } from '../../src/wallet/errors/wallet-not-found.error';
import { BetNotFoundError } from '../../src/wallet/errors/bet-not-found.error';
import { BetAlreadySettledError } from '../../src/wallet/errors/bet-already-settled.error';
import { IdempotencyKeyReusedError } from '../../src/wallet/errors/idempotency-key-reused.error';

// ─── Mock factories ───────────────────────────────────────────────────────────

interface TxMockOverrides {
  $queryRaw?: jest.Mock;
  player?: { findUnique: jest.Mock };
  wallet?: { update: jest.Mock };
  transaction?: {
    findUnique?: jest.Mock;
    findFirst?: jest.Mock;
    create?: jest.Mock;
  };
}

function makeTxMock(overrides: TxMockOverrides = {}) {
  return {
    $queryRaw: overrides.$queryRaw ?? jest.fn().mockResolvedValue([{ id: 'wallet-1', balance: '1000.00' }]),
    player: overrides.player ?? { findUnique: jest.fn().mockResolvedValue({ id: 'player-1' }) },
    wallet: overrides.wallet ?? { update: jest.fn().mockResolvedValue({}) },
    transaction: {
      findUnique: overrides.transaction?.findUnique ?? jest.fn().mockResolvedValue(null),
      findFirst: overrides.transaction?.findFirst ?? jest.fn().mockResolvedValue(null),
      create: overrides.transaction?.create ?? jest.fn().mockResolvedValue({
        id: 'txn-1',
        type: 'DEPOSIT',
        amount: { toString: () => '100.00' },
        status: 'COMPLETED',
        balanceAfter: { toString: () => '1100.00' },
      }),
    },
  };
}

function makePrisma(opts: {
  topLevelFindUnique?: jest.Mock;
  txOverrides?: TxMockOverrides;
  topLevel?: Partial<{
    player: { findUnique: jest.Mock };
    wallet: { findFirst: jest.Mock };
    transaction: { findMany: jest.Mock; count: jest.Mock };
  }>;
} = {}) {
  const tx = makeTxMock(opts.txOverrides);
  return {
    ...opts.topLevel,
    transaction: {
      findUnique: opts.topLevelFindUnique ?? jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn().mockImplementation((cb: (tx: unknown) => Promise<unknown>) => cb(tx)),
    _tx: tx,
  };
}

function makeCache() {
  return { setBalance: jest.fn().mockResolvedValue(undefined) };
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PLAYER = 'player-1';
const IDEM = 'idem-key-1';

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('WalletService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let cache: ReturnType<typeof makeCache>;
  let service: WalletService;

  beforeEach(() => {
    prisma = makePrisma();
    cache = makeCache();
    service = new WalletService(prisma as never, cache as never);
  });

  // ── deposit ──────────────────────────────────────────────────────────────────

  describe('deposit', () => {
    it('increases wallet balance by the deposit amount', async () => {
      prisma._tx.transaction.create.mockResolvedValue({
        id: 'txn-1',
        type: 'DEPOSIT',
        amount: { toString: () => '100.00' },
        status: 'COMPLETED',
        balanceAfter: { toString: () => '1100.00' },
      });

      const result = await service.deposit(PLAYER, { amount: 100, currency: 'SC' }, IDEM);

      expect(result.balance).toBe('1100.00');
      expect(result.transaction.type).toBe('DEPOSIT');
      expect(result.transaction.amount).toBe('100.00');
      expect(result.transaction.status).toBe('COMPLETED');
    });

    it('throws PlayerNotFoundError when player does not exist', async () => {
      prisma = makePrisma({ txOverrides: { player: { findUnique: jest.fn().mockResolvedValue(null) } } });
      service = new WalletService(prisma as never, cache as never);

      await expect(service.deposit(PLAYER, { amount: 100, currency: 'SC' }, IDEM))
        .rejects.toThrow(PlayerNotFoundError);
    });

    it('throws WalletNotFoundError when no wallet exists for currency', async () => {
      prisma = makePrisma({ txOverrides: { $queryRaw: jest.fn().mockResolvedValue([]) } });
      service = new WalletService(prisma as never, cache as never);

      await expect(service.deposit(PLAYER, { amount: 100, currency: 'XP' }, IDEM))
        .rejects.toThrow(WalletNotFoundError);
    });

    it('updates Redis cache after a successful deposit', async () => {
      await service.deposit(PLAYER, { amount: 100, currency: 'SC' }, IDEM);

      expect(cache.setBalance).toHaveBeenCalledWith(PLAYER, 'SC', '1100.00');
    });

    it('throws when idempotency key is missing', async () => {
      await expect(service.deposit(PLAYER, { amount: 100, currency: 'SC' }, ''))
        .rejects.toThrow();
    });
  });

  // ── withdraw ─────────────────────────────────────────────────────────────────

  describe('withdraw', () => {
    it('decreases wallet balance by the withdrawal amount', async () => {
      prisma._tx.transaction.create.mockResolvedValue({
        id: 'txn-2',
        type: 'WITHDRAWAL',
        amount: { toString: () => '50.00' },
        status: 'COMPLETED',
        balanceAfter: { toString: () => '950.00' },
      });

      const result = await service.withdraw(PLAYER, { amount: 50, currency: 'SC' }, IDEM);

      expect(result.balance).toBe('950.00');
      expect(result.transaction.type).toBe('WITHDRAWAL');
    });

    it('throws InsufficientBalanceError when withdrawal exceeds balance', async () => {
      await expect(service.withdraw(PLAYER, { amount: 2000, currency: 'SC' }, IDEM))
        .rejects.toThrow(InsufficientBalanceError);
    });

    it('does not call wallet.update when balance is insufficient', async () => {
      await expect(service.withdraw(PLAYER, { amount: 2000, currency: 'SC' }, IDEM))
        .rejects.toThrow();

      expect(prisma._tx.wallet.update).not.toHaveBeenCalled();
    });
  });

  // ── bet ───────────────────────────────────────────────────────────────────────

  describe('bet', () => {
    it('debits the bet amount from the wallet', async () => {
      prisma._tx.transaction.create.mockResolvedValue({
        id: 'txn-3',
        type: 'BET',
        amount: { toString: () => '10.00' },
        status: 'COMPLETED',
        balanceAfter: { toString: () => '990.00' },
      });

      const result = await service.bet(PLAYER, { amount: 10, currency: 'SC', gameId: 'game-1' }, IDEM);

      expect(result.balance).toBe('990.00');
      expect(result.transaction.type).toBe('BET');
    });

    it('throws InsufficientBalanceError when bet amount exceeds balance', async () => {
      await expect(service.bet(PLAYER, { amount: 5000, currency: 'SC', gameId: 'g' }, IDEM))
        .rejects.toThrow(InsufficientBalanceError);
    });
  });

  // ── win ───────────────────────────────────────────────────────────────────────

  describe('win', () => {
    const betTxn = { id: 'bet-1', type: 'BET', walletId: 'wallet-1', status: 'COMPLETED' };

    function makeWinPrisma(opts: {
      bet?: typeof betTxn | null;
      existingWin?: { id: string } | null;
    } = {}) {
      const { bet = betTxn, existingWin = null } = opts;
      const tx = makeTxMock({
        transaction: {
          findUnique: jest.fn().mockResolvedValue(bet),
          findFirst: jest.fn().mockResolvedValue(existingWin),
          create: jest.fn().mockResolvedValue({
            id: 'txn-win-1',
            type: 'WIN',
            amount: { toString: () => '25.00' },
            status: 'COMPLETED',
            balanceAfter: { toString: () => '1025.00' },
          }),
        },
        wallet: { update: jest.fn().mockResolvedValue({}) },
      });
      return {
        transaction: { findUnique: jest.fn().mockResolvedValue(null) },
        $transaction: jest.fn().mockImplementation((cb: (tx: unknown) => Promise<unknown>) => cb(tx)),
        _tx: tx,
      };
    }

    it('credits the win amount and links it to the bet', async () => {
      prisma = makeWinPrisma();
      service = new WalletService(prisma as never, cache as never);

      const result = await service.win(PLAYER, { amount: 25, currency: 'SC', betTransactionId: 'bet-1' }, IDEM);

      expect(result.balance).toBe('1025.00');
      expect(result.transaction.type).toBe('WIN');
    });

    it('throws BetNotFoundError when betTransactionId does not exist', async () => {
      prisma = makeWinPrisma({ bet: null });
      service = new WalletService(prisma as never, cache as never);

      await expect(service.win(PLAYER, { amount: 25, currency: 'SC', betTransactionId: 'ghost' }, IDEM))
        .rejects.toThrow(BetNotFoundError);
    });

    it('throws BetAlreadySettledError when bet already has a WIN', async () => {
      prisma = makeWinPrisma({ existingWin: { id: 'win-existing' } });
      service = new WalletService(prisma as never, cache as never);

      await expect(service.win(PLAYER, { amount: 25, currency: 'SC', betTransactionId: 'bet-1' }, IDEM))
        .rejects.toThrow(BetAlreadySettledError);
    });

    it('throws BetNotFoundError when bet belongs to a different wallet', async () => {
      const betOtherWallet = { ...betTxn, walletId: 'other-wallet' };
      prisma = makeWinPrisma({ bet: betOtherWallet });
      service = new WalletService(prisma as never, cache as never);

      await expect(service.win(PLAYER, { amount: 25, currency: 'SC', betTransactionId: 'bet-1' }, IDEM))
        .rejects.toThrow(BetNotFoundError);
    });
  });

  // ── idempotency ───────────────────────────────────────────────────────────────

  describe('idempotency', () => {
    it('replays stored transaction on duplicate key with matching payload', async () => {
      // Compute the real fingerprint the service will generate
      const fp = service.fingerprint({ playerId: PLAYER, amount: 100, currency: 'SC', type: 'DEPOSIT' });

      const existingTxn = {
        id: 'txn-existing',
        type: 'DEPOSIT',
        amount: { toString: () => '100.00' },
        status: 'COMPLETED',
        balanceAfter: { toString: () => '1100.00' },
        requestFingerprint: fp,
      };

      prisma = makePrisma({ topLevelFindUnique: jest.fn().mockResolvedValue(existingTxn) });
      service = new WalletService(prisma as never, cache as never);

      const result = await service.deposit(PLAYER, { amount: 100, currency: 'SC' }, IDEM);

      // Returns stored balanceAfter, not current balance
      expect(result.balance).toBe('1100.00');
      expect(result.transaction.id).toBe('txn-existing');

      // No new DB write
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('throws IdempotencyKeyReusedError when same key used with different payload', async () => {
      const fp = service.fingerprint({ playerId: PLAYER, amount: 100, currency: 'SC', type: 'DEPOSIT' });

      const existingTxn = {
        id: 'txn-existing',
        type: 'DEPOSIT',
        amount: { toString: () => '100.00' },
        status: 'COMPLETED',
        balanceAfter: { toString: () => '1100.00' },
        requestFingerprint: fp,
      };

      prisma = makePrisma({ topLevelFindUnique: jest.fn().mockResolvedValue(existingTxn) });
      service = new WalletService(prisma as never, cache as never);

      // Different amount → different fingerprint → conflict
      await expect(service.deposit(PLAYER, { amount: 999, currency: 'SC' }, IDEM))
        .rejects.toThrow(IdempotencyKeyReusedError);
    });

    it('does not reserve the idempotency key when a mutation fails', async () => {
      prisma = makePrisma({ txOverrides: { player: { findUnique: jest.fn().mockResolvedValue(null) } } });
      service = new WalletService(prisma as never, cache as never);

      await expect(service.deposit(PLAYER, { amount: 100, currency: 'SC' }, IDEM))
        .rejects.toThrow(PlayerNotFoundError);

      expect(prisma._tx.transaction.create).not.toHaveBeenCalled();
    });
  });

  // ── getTransactions ───────────────────────────────────────────────────────────

  describe('getTransactions', () => {
    function makeGetPrisma(opts: {
      playerExists?: boolean;
      walletExists?: boolean;
      count?: number;
      txns?: Array<{ id: string; type: string; amount: { toString(): string }; status: string; createdAt: Date }>;
    } = {}) {
      const {
        playerExists = true,
        walletExists = true,
        count = 25,
        txns = Array.from({ length: 5 }, (_, i) => ({
          id: `txn-${i}`,
          type: 'DEPOSIT',
          amount: { toString: () => '100.00' },
          status: 'COMPLETED',
          createdAt: new Date(),
        })),
      } = opts;

      return {
        transaction: { findUnique: jest.fn().mockResolvedValue(null) },
        player: { findUnique: jest.fn().mockResolvedValue(playerExists ? { id: PLAYER } : null) },
        wallet: { findFirst: jest.fn().mockResolvedValue(walletExists ? { id: 'wallet-1' } : null) },
        transaction2: {
          findMany: jest.fn().mockResolvedValue(txns),
          count: jest.fn().mockResolvedValue(count),
        },
      };
    }

    it('returns paginated transactions with correct metadata', async () => {
      const txns = Array.from({ length: 5 }, (_, i) => ({
        id: `txn-${i}`,
        type: 'DEPOSIT',
        amount: { toString: () => '100.00' },
        status: 'COMPLETED',
        createdAt: new Date(),
      }));

      const txPrisma = {
        player: { findUnique: jest.fn().mockResolvedValue({ id: PLAYER }) },
        wallet: { findFirst: jest.fn().mockResolvedValue({ id: 'wallet-1' }) },
        transaction: {
          findUnique: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue(txns),
          count: jest.fn().mockResolvedValue(25),
        },
        $transaction: jest.fn(),
        _tx: makeTxMock(),
      };

      service = new WalletService(txPrisma as never, cache as never);

      const result = await service.getTransactions(PLAYER, { currency: 'SC', page: 2, limit: 5 });

      expect(result.transactions).toHaveLength(5);
      expect(result.pagination.page).toBe(2);
      expect(result.pagination.limit).toBe(5);
      expect(result.pagination.total).toBe(25);
      expect(result.pagination.totalPages).toBe(5);
    });

    it('throws PlayerNotFoundError when player does not exist', async () => {
      const txPrisma = {
        player: { findUnique: jest.fn().mockResolvedValue(null) },
        transaction: { findUnique: jest.fn().mockResolvedValue(null) },
        $transaction: jest.fn(),
        _tx: makeTxMock(),
      };
      service = new WalletService(txPrisma as never, cache as never);

      await expect(service.getTransactions('ghost', { currency: 'SC', page: 1, limit: 20 }))
        .rejects.toThrow(PlayerNotFoundError);
    });

    it('throws WalletNotFoundError when player has no wallet for currency', async () => {
      const txPrisma = {
        player: { findUnique: jest.fn().mockResolvedValue({ id: PLAYER }) },
        wallet: { findFirst: jest.fn().mockResolvedValue(null) },
        transaction: { findUnique: jest.fn().mockResolvedValue(null) },
        $transaction: jest.fn(),
        _tx: makeTxMock(),
      };
      service = new WalletService(txPrisma as never, cache as never);

      await expect(service.getTransactions(PLAYER, { currency: 'XP', page: 1, limit: 20 }))
        .rejects.toThrow(WalletNotFoundError);
    });
  });
});
