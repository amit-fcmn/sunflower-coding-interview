export class IdempotencyKeyReusedError extends Error {
  constructor() {
    super('Idempotency key has already been used with a different request payload');
    this.name = 'IdempotencyKeyReusedError';
  }
}
