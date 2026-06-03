# Handover — Player Wallet Service

**Date:** 2026-06-03  
**Audience:** Next developer or agent continuing this assignment  
**Repo:** `player-wallet-assignment` (NestJS + Prisma + PostgreSQL + Redis)

---

## 1. What this session covered

The immediate problem in chat was **`npm run db:reset` failing** with Prisma error **P1012** (`Environment variable not found: DATABASE_URL`).

### Decisions and actions taken

| Topic | Decision |
|-------|----------|
| **Root cause** | Prisma reads `DATABASE_URL` from the environment. The README documents `docker compose up -d` but **does not mention creating a `.env` file**, so CLI commands fail on a fresh clone. |
| **Fix applied** | Added **`.env`** at repo root with a URL aligned to `docker-compose.yml`: `postgresql://postgres:postgres@localhost:5432/wallet_service` |
| **Local infra** | Use existing **`docker-compose.yml`**: Postgres 16 (`wallet_service` DB) + Redis 7 on default ports. |
| **Not done in agent environment** | `docker compose up -d` and `npm run db:reset` could not be verified here (Docker socket permission denied). **You must run these on the host machine.** |

### User terminal context (before fix)

- Command: `npm run db:reset` (comment in shell: “applies the new migration + re-seeds”).
- Prisma 6.19.2 loaded schema but stopped at validation because `DATABASE_URL` was unset.
- User indicated **Docker is available** on their machine — use it for Postgres/Redis, not a remote DB.

---

## 2. Current implementation status

### Done (uncommitted / untracked on `main`)

Core wallet assignment appears **largely implemented** on the working tree. Git summary at handover time:

**Modified (tracked):**

- `prisma/schema.prisma` — added `balanceAfter`, `requestFingerprint` on `Transaction`
- `src/wallet/wallet.controller.ts` — thin controller delegating to `WalletService`
- `src/wallet/wallet.module.ts` — wires service, Redis cache, exception filter
- DTOs — minor validation tweaks (`maxDecimalPlaces: 2`)
- `jest.config.ts`, `package-lock.json`, `tests/health.test.ts`

**New (untracked):**

- `src/wallet/wallet.service.ts` — full business logic (~329 lines)
- `src/wallet/redis-wallet-cache.service.ts` — bonus Redis cache
- `src/wallet/errors/*` — domain errors
- `src/wallet/filters/wallet-exception.filter.ts`
- `tests/unit/wallet.service.spec.ts`
- `tests/integration/wallet.integration.test.ts`
- `CONTEXT.md`, `DESIGN.md`, `.env`, `.gitignore`

### Schema vs migrations — **important blocker**

`prisma/schema.prisma` now requires:

- `Transaction.balanceAfter` (required `Decimal`)
- `Transaction.requestFingerprint` (optional `String`)

The **only checked-in migration** (`prisma/migrations/20260219083116_init/migration.sql`) **does not** include these columns. Until a new migration is created and applied, **`db:reset` / `db:migrate` against a fresh DB will not match the schema the code expects.**

**Next step for whoever continues:**

```bash
docker compose up -d
# ensure .env exists (see section 4)
npx prisma migrate dev --name add_idempotency_snapshot_fields
npm run db:reset   # or migrate + seed
npm test
```

If you only reset without generating a migration, Prisma will apply `init` and the DB will be missing `balanceAfter` / `requestFingerprint`.

---

## 3. Architecture and design decisions

Full rationale is in **`DESIGN.md`**; domain language is in **`CONTEXT.md`**. Summary for quick orientation:

### Concurrency

- **Pessimistic locking** via raw SQL: `SELECT … FROM "Wallet" … FOR UPDATE` inside `prisma.$transaction`.
- Rejected for this assignment: optimistic versioning, Redis distributed locks (extra failure domain; Postgres transaction is enough).

### Idempotency

- Header: `X-Idempotency-Key` (required on mutations; empty → `400 VALIDATION_ERROR`).
- Keys stored **only on successful** `transaction.create` inside the same DB transaction as the balance update. Failed mutations roll back → key not consumed → client can retry.
- **`requestFingerprint`**: SHA-256 of JSON with **sorted keys** (`fingerprint()` in `WalletService`). Same key + different payload → `409 IDEMPOTENCY_KEY_REUSED`.
- **`balanceAfter` snapshot**: idempotent replay returns **stored** `balanceAfter`, not live wallet balance (handles A→B→A: deposit, withdraw, replay deposit).
- Pre-check `findUnique` before transaction; concurrent duplicate inserts hit unique on `idempotencyKey` → Prisma `P2002`.

### P2002 race handling — known gap

`runMutation()` catches `P2002` on `idempotencyKey` but currently **throws `IdempotencyKeyReusedError` (409)** with a log line, instead of re-fetching and replaying the winner’s result. **`DESIGN.md` describes replay on conflict**; integration tests may still pass if they don’t assert the concurrent-duplicate-key path. Worth fixing if strict idempotent replay under concurrent identical requests is required.

### Redis (bonus)

- `RedisWalletCache`: key `wallet:balance:{playerId}:{currency}`, TTL 300s, updated after successful mutations.
- **Graceful degradation**: connect failures / errors log and skip cache; Postgres remains source of truth.
- **No read-through** for `GET /transactions` (Postgres only).

### Money

- **`decimal.js`** for all balance math; schema `DECIMAL(18, 2)`; DTOs reject more than 2 decimal places.

### HTTP / NestJS

- Domain errors in `src/wallet/errors/` (plain `Error` subclasses).
- `WalletExceptionFilter` registered as `APP_FILTER` in `WalletModule` maps errors to `{ error, message }` per README.
- `ApiKeyGuard` pre-built; default `API_KEY` = `test-api-key` (see README).

### Endpoints implemented

| Method | Path | Notes |
|--------|------|--------|
| POST | `/players/:id/wallet/deposit` | |
| POST | `/players/:id/wallet/withdraw` | `INSUFFICIENT_BALANCE` |
| POST | `/players/:id/wallet/bet` | `gameId` in metadata |
| POST | `/players/:id/wallet/win` | `betTransactionId` → `referenceId`; settlement checks |
| GET | `/players/:id/wallet/transactions` | pagination; `currency` required |

---

## 4. Local setup (checklist)

```bash
# 1. Infrastructure
docker compose up -d

# 2. Environment (.env — created in this session; not in README)
#    Match docker-compose postgres service:
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/wallet_service"
# Optional:
# REDIS_HOST=localhost
# REDIS_PORT=6379
# API_KEY=test-api-key

# 3. Dependencies
npm install

# 4. Database (after migration for new columns exists)
npm run db:migrate    # or db:reset to drop + migrate + seed

# 5. Run / verify
npm run dev
curl http://localhost:3000/health

# 6. Tests
npm test              # unit: no DB; integration: needs Postgres (+ seed)
```

**Seed data:** 5 players, each with **SC** and **GC** wallets at **1000.00** (`prisma/seed.ts`).

---

## 5. Testing

| Suite | Path | Needs DB |
|-------|------|----------|
| Health + API key | `tests/health.test.ts` | No (in-memory app) |
| Unit | `tests/unit/wallet.service.spec.ts` | No (mocked Prisma) |
| Integration | `tests/integration/wallet.integration.test.ts` | **Yes** — full `AppModule`, real Postgres |

**Concurrency proof:** `tests/integration/wallet.integration.test.ts` — `describe('Concurrency')` includes two concurrent bets of 100 against balance 150; exactly one must succeed.

**Idempotency proof:** A→B→A replay test for deposit key after intervening withdrawal.

---

## 6. Key files map

```
src/wallet/wallet.service.ts          # Core logic: lock, mutate, idempotency, win settlement
src/wallet/wallet.controller.ts       # HTTP wiring
src/wallet/redis-wallet-cache.service.ts
src/wallet/filters/wallet-exception.filter.ts
src/wallet/errors/*.error.ts
prisma/schema.prisma                  # Source of truth for models (ahead of init migration)
prisma/migrations/20260219083116_init/
prisma/seed.ts
docker-compose.yml
.env                                  # Local only — see section 7
DESIGN.md                             # Trade-offs and scale notes
CONTEXT.md                            # Glossary and invariants
README.md                             # Assignment spec (does not document .env)
```

---

## 7. Repo hygiene recommendations

Not done in this session; suggested for the next owner:

1. **Add `.env` to `.gitignore`** — `.gitignore` exists but only lists build artifacts; `.env` is currently **untracked** and contains DB credentials pattern.
2. **Add `.env.example`** with `DATABASE_URL` (and optional Redis/API_KEY) so README setup is complete.
3. **Commit the new Prisma migration** once `migrate dev` is run so `db:reset` works for reviewers.
4. **Update README “Setup”** with copy-from-`.env.example` step.

---

## 8. Suggested next tasks (priority)

1. **Generate and commit Prisma migration** for `balanceAfter` + `requestFingerprint`.
2. **Run `docker compose up -d` + `npm run db:reset` + `npm test`** on host; fix any failures.
3. **P2002 handler** — align with DESIGN (replay vs 409) if product requires it.
4. **Commit** implementation + tests + `DESIGN.md` / `CONTEXT.md` (exclude `.env` or use `.env.example`).
5. Optional: submission zip per README (no `node_modules`).

---

## 9. Reference: conversation-only notes

- User was about to run **`npm run db:reset`** after schema changes; blocked until `DATABASE_URL` existed.
- Agent could not confirm Docker/reset in sandbox; **validation is on the developer machine**.
- Prisma warns `package.json#prisma` seed config is deprecated in Prisma 7 — non-blocking for now.
- Terminal also showed intent to run **`npm test`** (unit vs integration split noted in shell comment).

---

## 10. Where to read more

| Document | Purpose |
|----------|---------|
| `README.md` | Assignment requirements, API contract, evaluation criteria |
| `DESIGN.md` | Concurrency, idempotency, Redis, decimals, scale trade-offs |
| `CONTEXT.md` | Domain terms, invariants, idempotency replay rules |

If anything in this handover conflicts with the code, **trust the code and git diff** and update this file.
