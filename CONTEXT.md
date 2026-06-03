# Domain Glossary

## Core Entities

### Player
A registered user of the gaming platform. Identified by a stable `id` (CUID). Each player may hold multiple **Wallets**, one per currency.

### Wallet
A ledger entry that tracks a player's spendable balance in a specific currency (e.g. `SC` for Social Coins, `GC` for Game Coins). The `balance` column is the authoritative source of truth — Redis is a cache only.

### Transaction
An immutable record of a balance event. Types:

| Type | Direction | Notes |
|------|-----------|-------|
| `DEPOSIT` | Credit | Adds funds to wallet |
| `WITHDRAWAL` | Debit | Removes funds; fails if balance insufficient |
| `BET` | Debit | Places a game wager; requires `gameId` in metadata |
| `WIN` | Credit | Credits winnings; linked to its `BET` via `referenceId` |
| `ROLLBACK` | Credit | Reverses a prior transaction (bonus, out of scope) |

### Settlement
A `BET` is **settled** once a `WIN` transaction with `referenceId = bet.id` exists. A settled bet cannot be won again (`BET_ALREADY_SETTLED`).

### Idempotency Key
A client-supplied unique string (`X-Idempotency-Key` header) scoped per-request. The service stores the key only on **success** (`COMPLETED` transactions). A failed mutation does not consume its key — the client may retry.

### Idempotency Replay
When a request arrives with a key that was already stored, the service compares the `requestFingerprint` (SHA-256 hash of the normalized payload) against what was stored at first success:
- **Match** → return the stored `transaction` and `balanceAfter` unchanged (no DB write).
- **Mismatch** → `409 IDEMPOTENCY_KEY_REUSED`.

### `balanceAfter`
A snapshot of the wallet balance captured at the moment a transaction is created. Returned verbatim on replay, which preserves correctness in scenarios where the balance has changed since (A→B→A pattern).

### `requestFingerprint`
A SHA-256 hex digest of the sorted normalized request payload (playerId, currency, type, amount, and operation-specific fields like `gameId` or `betTransactionId`). Used to detect same-key/different-payload conflicts.

## Invariants

1. `Wallet.balance` never goes negative.
2. Each `BET` may have at most one `WIN`.
3. A `WIN` must reference a `BET` on the same wallet with `status = COMPLETED`.
4. Idempotency keys are global (not scoped per player or endpoint); the fingerprint check prevents accidental cross-endpoint reuse.
