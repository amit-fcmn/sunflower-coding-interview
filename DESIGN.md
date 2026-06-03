# Wallet Service — Design Document

## Concurrency: why `SELECT … FOR UPDATE`

### The problem
Two simultaneous withdrawals against a balance of $150 must not both succeed. A naive read-modify-write without a lock creates a race: both reads see $150, both decide they have enough, both write $50 — net loss of $100 with no corresponding credits.

### The choice: pessimistic row locking
Every mutation enters a `$transaction` block and begins with:
```sql
SELECT id, balance FROM "Wallet"
WHERE "playerId" = $1 AND currency = $2
FOR UPDATE
```
This acquires an exclusive row lock. The second concurrent request blocks at the `SELECT` until the first commits. Once the first commit lands with the new balance, the second read sees the updated value and can make a correct decision.

**Why not optimistic locking?**  
Optimistic locking (version column + retry-on-conflict) is better when contention is rare and writes are cheap. For a wallet the cost of a lost update is a real financial error, not just a retry opportunity. Pessimistic locking is the safer default at this scale.

**Why not Redis locks?**  
Redis distributed locks introduce a second failure domain (what happens if Redis is down or the lock TTL expires mid-transaction?). PostgreSQL's `FOR UPDATE` is already atomic with the surrounding transaction — no external coordination needed.

## Idempotency design

### Key storage
The `idempotencyKey` is only stored as part of the `transaction.create` inside `$transaction`. A failed mutation (e.g. `INSUFFICIENT_BALANCE`) rolls back the entire transaction, including any partial writes — the key is never persisted, so the client can retry.

### Strict replay: `balanceAfter` snapshot
The `balanceAfter` column captures the wallet balance at the exact moment the transaction committed. On replay, this stored value is returned verbatim rather than re-reading the current wallet balance.

This handles the A→B→A scenario correctly:
1. Key A: deposit 100 → balance 1100, store `balanceAfter = 1100`
2. Key B: withdraw 200 → balance 900
3. Key A again: replay → return `balanceAfter = 1100` from stored txn

Without this snapshot, replaying A after B would return 900 (current balance), which is wrong.

### Fingerprint for mismatch detection
The `requestFingerprint` (SHA-256 of sorted payload) is stored alongside the idempotency key. If a later request presents the same key but a different payload, the service returns `409 IDEMPOTENCY_KEY_REUSED` rather than silently replaying or overwriting.

### TOCTOU race on duplicate keys
Between the pre-check `findUnique` and the `transaction.create` inside `$transaction`, two concurrent identical requests can both see "key not found" and both attempt to insert. PostgreSQL's unique constraint on `idempotencyKey` rejects the second with error code `P2002`. The service catches `P2002` and surfaces a `409` (safe, since the first request succeeded).

## Redis cache

Redis stores `wallet:balance:{playerId}:{currency}` as a string with `EX 300` (5-minute TTL). It is updated after every successful mutation. The TTL is a safety net against stale values in the event of a missed invalidation.

**Failure mode**: If Redis is unreachable, all mutations continue to work — PostgreSQL is the single source of truth. The cache service logs the error and returns silently.

**No read-through**: Balance reads (transaction history) go directly to Postgres. The cache exists to speed up hypothetical read-only balance endpoints, not the current GET /transactions which is Postgres-only by design.

## Decimal arithmetic

All balance math uses `decimal.js` rather than native `number`. JavaScript floats cannot represent 0.1 + 0.2 exactly. Even a single floating-point error in a balance update compounds over millions of transactions. `Decimal` arithmetic is exact.

The schema stores balances as `DECIMAL(18, 2)` — at most 2 fractional digits. The DTO validates `amount` with `@IsNumber({ maxDecimalPlaces: 2 })` to reject inputs like `10.999` before they reach Postgres.

## Error handling

Domain errors live in `src/wallet/errors/` as plain `Error` subclasses — no NestJS dependency. `WalletExceptionFilter` maps them to HTTP responses. This keeps `WalletService` testable without HTTP infrastructure.

| Error class | HTTP status | Error code |
|------------|-------------|------------|
| `InsufficientBalanceError` | 400 | `INSUFFICIENT_BALANCE` |
| `PlayerNotFoundError` | 404 | `PLAYER_NOT_FOUND` |
| `WalletNotFoundError` | 404 | `WALLET_NOT_FOUND` |
| `BetNotFoundError` | 404 | `BET_NOT_FOUND` |
| `BetAlreadySettledError` | 400 | `BET_ALREADY_SETTLED` |
| `IdempotencyKeyReusedError` | 409 | `IDEMPOTENCY_KEY_REUSED` |

## What changes at 10× scale

**10× (single Postgres, vertical scaling)**
- `FOR UPDATE` locks serialize wallet mutations — throughput per wallet is bounded by the lock wait queue. A high-bet player becomes a hot row. Mitigation: vertical scale + PgBouncer connection pooling.
- Redis read-through for `/balance` endpoint (currently absent) would reduce Postgres read load.

## What changes at 100× scale

**100× (need horizontal sharding)**

| Problem | Solution |
|---------|----------|
| Per-wallet lock contention | Shard wallets across multiple Postgres instances by `playerId` hash. Each shard is authoritative for its slice. |
| Cross-shard transactions (e.g. transfer) | Saga pattern / outbox + compensating transactions. |
| Event ordering | Replace synchronous writes with an append-only ledger (event sourcing). Balance = fold over events. |
| Redis cache invalidation | Pub/sub cache invalidation or move to per-shard Redis. |
| Read replicas | Route `GET /transactions` to a read replica to offload primary. |
| Observability | Structured logging per transaction, distributed tracing (OpenTelemetry), balance reconciliation job. |

**Separate ledger service**
At 100× the wallet logic warrants its own service with its own Postgres cluster, owned by a dedicated team. Other services request balance changes via an event bus — they never write to the wallet database directly.
