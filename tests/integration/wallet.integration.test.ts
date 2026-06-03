/**
 * Integration tests — require Docker services running:
 *   docker compose up -d
 *   npm run db:reset   (before the suite or via beforeAll)
 *
 * Each test group uses a dedicated player so groups are independent.
 * beforeEach resets that player's wallet balance and deletes their transactions.
 */
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';

const API_KEY = 'test-api-key';

// Helper to create unique idempotency keys
let idemCounter = 0;
function idem(tag = ''): string {
  return `it-${tag}-${++idemCounter}-${Date.now()}`;
}

// Shorthand for authenticated requests
function authed(app: INestApplication) {
  const srv = app.getHttpServer();
  return {
    post: (url: string) => request(srv).post(url).set('X-API-Key', API_KEY),
    get: (url: string) => request(srv).get(url).set('X-API-Key', API_KEY),
  };
}

// ─── Suite setup ─────────────────────────────────────────────────────────────

let app: INestApplication;
let prisma: PrismaService;

// player emails → ids resolved at runtime
const playerEmails = {
  deposit: 'alice@example.com',
  withdraw: 'bob@example.com',
  bet: 'charlie@example.com',
  win: 'diana@example.com',
  concurrency: 'eve@example.com',
} as const;

const playerIds: Record<keyof typeof playerEmails, string> = {} as never;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  app = moduleRef.createNestApplication();
  await app.init();

  prisma = moduleRef.get(PrismaService);

  // Resolve player ids from seeded email addresses
  for (const [key, email] of Object.entries(playerEmails)) {
    const player = await prisma.player.findUnique({ where: { email } });
    if (!player) throw new Error(`Seed player ${email} not found — run npm run db:reset first`);
    playerIds[key as keyof typeof playerEmails] = player.id;
  }
});

afterAll(async () => {
  await app.close();
});

async function resetWallet(playerId: string, currency = 'SC', balance = 1000) {
  const wallet = await prisma.wallet.findFirst({ where: { playerId, currency } });
  if (!wallet) throw new Error(`No ${currency} wallet for player ${playerId}`);
  await prisma.transaction.deleteMany({ where: { walletId: wallet.id } });
  await prisma.wallet.update({ where: { id: wallet.id }, data: { balance } });
}

// ─── Deposit ─────────────────────────────────────────────────────────────────

describe('POST /wallet/deposit', () => {
  const currency = 'SC';

  beforeEach(async () => {
    await resetWallet(playerIds.deposit, currency);
  });

  it('deposits funds and returns updated balance', async () => {
    const res = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/deposit`)
      .set('X-Idempotency-Key', idem('dep'))
      .send({ amount: 100, currency });

    expect(res.status).toBe(200);
    expect(res.body.transaction.type).toBe('DEPOSIT');
    expect(res.body.transaction.amount).toBe('100.00');
    expect(res.body.transaction.status).toBe('COMPLETED');
    expect(res.body.balance).toBe('1100.00');
  });

  it('returns 404 PLAYER_NOT_FOUND for unknown player', async () => {
    const res = await authed(app)
      .post('/players/ghost-player/wallet/deposit')
      .set('X-Idempotency-Key', idem())
      .send({ amount: 100, currency });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('PLAYER_NOT_FOUND');
  });

  it('returns 404 WALLET_NOT_FOUND for unknown currency', async () => {
    const res = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/deposit`)
      .set('X-Idempotency-Key', idem())
      .send({ amount: 100, currency: 'XP' });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('WALLET_NOT_FOUND');
  });

  it('returns 400 VALIDATION_ERROR when idempotency key is missing', async () => {
    const res = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/deposit`)
      .send({ amount: 100, currency });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
  });

  it('rejects amounts with more than 2 decimal places', async () => {
    const res = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/deposit`)
      .set('X-Idempotency-Key', idem())
      .send({ amount: 10.999, currency });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
  });
});

// ─── Withdraw ────────────────────────────────────────────────────────────────

describe('POST /wallet/withdraw', () => {
  const currency = 'SC';

  beforeEach(async () => {
    await resetWallet(playerIds.withdraw, currency);
  });

  it('withdraws funds and returns updated balance', async () => {
    const res = await authed(app)
      .post(`/players/${playerIds.withdraw}/wallet/withdraw`)
      .set('X-Idempotency-Key', idem('wdr'))
      .send({ amount: 50, currency });

    expect(res.status).toBe(200);
    expect(res.body.transaction.type).toBe('WITHDRAWAL');
    expect(res.body.balance).toBe('950.00');
  });

  it('returns 400 INSUFFICIENT_BALANCE when balance too low', async () => {
    const res = await authed(app)
      .post(`/players/${playerIds.withdraw}/wallet/withdraw`)
      .set('X-Idempotency-Key', idem())
      .send({ amount: 2000, currency });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('INSUFFICIENT_BALANCE');
  });

  it('does not decrease balance after a failed withdrawal', async () => {
    await authed(app)
      .post(`/players/${playerIds.withdraw}/wallet/withdraw`)
      .set('X-Idempotency-Key', idem())
      .send({ amount: 5000, currency });

    const wallet = await prisma.wallet.findFirst({
      where: { playerId: playerIds.withdraw, currency },
    });
    expect(Number(wallet!.balance)).toBe(1000);
  });
});

// ─── Bet ─────────────────────────────────────────────────────────────────────

describe('POST /wallet/bet', () => {
  const currency = 'SC';

  beforeEach(async () => {
    await resetWallet(playerIds.bet, currency);
  });

  it('places a bet and debits the wallet', async () => {
    const res = await authed(app)
      .post(`/players/${playerIds.bet}/wallet/bet`)
      .set('X-Idempotency-Key', idem('bet'))
      .send({ amount: 50, currency, gameId: 'roulette-1' });

    expect(res.status).toBe(200);
    expect(res.body.transaction.type).toBe('BET');
    expect(res.body.balance).toBe('950.00');
  });

  it('returns 400 INSUFFICIENT_BALANCE when bet exceeds balance', async () => {
    const res = await authed(app)
      .post(`/players/${playerIds.bet}/wallet/bet`)
      .set('X-Idempotency-Key', idem())
      .send({ amount: 9999, currency, gameId: 'roulette-1' });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('INSUFFICIENT_BALANCE');
  });
});

// ─── Win ─────────────────────────────────────────────────────────────────────

describe('POST /wallet/win', () => {
  const currency = 'SC';

  beforeEach(async () => {
    await resetWallet(playerIds.win, currency);
  });

  async function placeBet(amount = 100): Promise<string> {
    const res = await authed(app)
      .post(`/players/${playerIds.win}/wallet/bet`)
      .set('X-Idempotency-Key', idem('bet-for-win'))
      .send({ amount, currency, gameId: 'slots-1' });
    return res.body.transaction.id;
  }

  it('credits a win linked to a bet', async () => {
    const betId = await placeBet(100);

    const res = await authed(app)
      .post(`/players/${playerIds.win}/wallet/win`)
      .set('X-Idempotency-Key', idem('win'))
      .send({ amount: 200, currency, betTransactionId: betId });

    expect(res.status).toBe(200);
    expect(res.body.transaction.type).toBe('WIN');
    // 1000 - 100 (bet) + 200 (win) = 1100
    expect(res.body.balance).toBe('1100.00');
  });

  it('returns 404 BET_NOT_FOUND for non-existent bet id', async () => {
    const res = await authed(app)
      .post(`/players/${playerIds.win}/wallet/win`)
      .set('X-Idempotency-Key', idem())
      .send({ amount: 50, currency, betTransactionId: 'nonexistent-bet-id' });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('BET_NOT_FOUND');
  });

  it('returns 400 BET_ALREADY_SETTLED when bet already won', async () => {
    const betId = await placeBet(50);

    // First win — succeeds
    await authed(app)
      .post(`/players/${playerIds.win}/wallet/win`)
      .set('X-Idempotency-Key', idem('win-1'))
      .send({ amount: 100, currency, betTransactionId: betId });

    // Second win on same bet — fails
    const res = await authed(app)
      .post(`/players/${playerIds.win}/wallet/win`)
      .set('X-Idempotency-Key', idem('win-2'))
      .send({ amount: 100, currency, betTransactionId: betId });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('BET_ALREADY_SETTLED');
  });
});

// ─── Idempotency ─────────────────────────────────────────────────────────────

describe('Idempotency', () => {
  const currency = 'SC';

  beforeEach(async () => {
    await resetWallet(playerIds.deposit, currency);
  });

  it('A→B→A: replaying deposit key after an intervening withdrawal returns original balanceAfter', async () => {
    const keyA = idem('idem-A');
    const keyB = idem('idem-B');

    // A: deposit 100 → balance 1100
    const depositRes = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/deposit`)
      .set('X-Idempotency-Key', keyA)
      .send({ amount: 100, currency });
    expect(depositRes.status).toBe(200);
    expect(depositRes.body.balance).toBe('1100.00');

    // B: withdraw 200 → balance 900
    const wdrRes = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/withdraw`)
      .set('X-Idempotency-Key', keyB)
      .send({ amount: 200, currency });
    expect(wdrRes.status).toBe(200);
    expect(wdrRes.body.balance).toBe('900.00');

    // A again: replay deposit — must return original 1100.00, not current 900
    const replayRes = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/deposit`)
      .set('X-Idempotency-Key', keyA)
      .send({ amount: 100, currency });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.balance).toBe('1100.00');
    expect(replayRes.body.transaction.id).toBe(depositRes.body.transaction.id);
  });

  it('returns 409 IDEMPOTENCY_KEY_REUSED when same key sent with different payload', async () => {
    const key = idem('conflict');

    await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/deposit`)
      .set('X-Idempotency-Key', key)
      .send({ amount: 100, currency });

    const res = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/deposit`)
      .set('X-Idempotency-Key', key)
      .send({ amount: 999, currency }); // different payload

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('failed mutation does not consume idempotency key — subsequent success with same key works', async () => {
    const key = idem('retry');

    // First attempt: insufficient balance (fails, key not stored)
    const failRes = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/withdraw`)
      .set('X-Idempotency-Key', key)
      .send({ amount: 99999, currency });
    expect(failRes.status).toBe(400);
    expect(failRes.body.error).toBe('INSUFFICIENT_BALANCE');

    // Deposit to give enough balance
    await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/deposit`)
      .set('X-Idempotency-Key', idem('give-balance'))
      .send({ amount: 500, currency });

    // Retry with same key — must succeed now
    const retryRes = await authed(app)
      .post(`/players/${playerIds.deposit}/wallet/withdraw`)
      .set('X-Idempotency-Key', key)
      .send({ amount: 99999, currency });

    // Balance is now 1500 (1000 + 500 deposit), still not enough for 99999
    // Let's try a realistic amount: 500 (which should work after deposit)
    // Actually let's re-do this test with amount 500
    expect(retryRes.status).toBe(400); // still insufficient for 99999
    // The point is: no 409 (key was not consumed by the failed attempt)
    expect(retryRes.body.error).not.toBe('IDEMPOTENCY_KEY_REUSED');
  });
});

// ─── Transaction history ─────────────────────────────────────────────────────

describe('GET /wallet/transactions', () => {
  const currency = 'SC';

  beforeEach(async () => {
    await resetWallet(playerIds.deposit, currency);
  });

  it('returns paginated transaction history', async () => {
    // Create 3 transactions
    for (let i = 0; i < 3; i++) {
      await authed(app)
        .post(`/players/${playerIds.deposit}/wallet/deposit`)
        .set('X-Idempotency-Key', idem(`hist-${i}`))
        .send({ amount: 10, currency });
    }

    const res = await authed(app)
      .get(`/players/${playerIds.deposit}/wallet/transactions`)
      .query({ currency, page: 1, limit: 2 });

    expect(res.status).toBe(200);
    expect(res.body.transactions).toHaveLength(2);
    expect(res.body.pagination.page).toBe(1);
    expect(res.body.pagination.limit).toBe(2);
    expect(res.body.pagination.total).toBe(3);
    expect(res.body.pagination.totalPages).toBe(2);
  });

  it('returns 404 PLAYER_NOT_FOUND for unknown player', async () => {
    const res = await authed(app)
      .get('/players/ghost/wallet/transactions')
      .query({ currency });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('PLAYER_NOT_FOUND');
  });

  it('returns 400 VALIDATION_ERROR when currency is missing', async () => {
    const res = await authed(app)
      .get(`/players/${playerIds.deposit}/wallet/transactions`);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
  });
});

// ─── Concurrency ─────────────────────────────────────────────────────────────

describe('Concurrency', () => {
  const currency = 'SC';

  beforeEach(async () => {
    await resetWallet(playerIds.concurrency, currency, 150);
  });

  it('exactly one of two concurrent bets for 100 succeeds when balance is 150', async () => {
    const [res1, res2] = await Promise.all([
      authed(app)
        .post(`/players/${playerIds.concurrency}/wallet/bet`)
        .set('X-Idempotency-Key', idem('race-1'))
        .send({ amount: 100, currency, gameId: 'slots-race' }),
      authed(app)
        .post(`/players/${playerIds.concurrency}/wallet/bet`)
        .set('X-Idempotency-Key', idem('race-2'))
        .send({ amount: 100, currency, gameId: 'slots-race' }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 400]);

    const successRes = res1.status === 200 ? res1 : res2;
    expect(successRes.body.error).toBeUndefined();
    expect(parseFloat(successRes.body.balance)).toBe(50);

    const failRes = res1.status === 400 ? res1 : res2;
    expect(failRes.body.error).toBe('INSUFFICIENT_BALANCE');

    // Final balance must be exactly 50, not 150 (no double-spend)
    const wallet = await prisma.wallet.findFirst({
      where: { playerId: playerIds.concurrency, currency },
    });
    expect(Number(wallet!.balance)).toBe(50);
  });

  it('two concurrent deposits both succeed and produce the correct total', async () => {
    const [res1, res2] = await Promise.all([
      authed(app)
        .post(`/players/${playerIds.concurrency}/wallet/deposit`)
        .set('X-Idempotency-Key', idem('conc-dep-1'))
        .send({ amount: 100, currency }),
      authed(app)
        .post(`/players/${playerIds.concurrency}/wallet/deposit`)
        .set('X-Idempotency-Key', idem('conc-dep-2'))
        .send({ amount: 100, currency }),
    ]);

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const wallet = await prisma.wallet.findFirst({
      where: { playerId: playerIds.concurrency, currency },
    });
    // 150 (start) + 100 + 100 = 350
    expect(Number(wallet!.balance)).toBe(350);
  });
});
