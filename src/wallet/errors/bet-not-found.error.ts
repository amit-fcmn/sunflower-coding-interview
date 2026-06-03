export class BetNotFoundError extends Error {
  constructor(betTransactionId: string) {
    super(`Bet transaction not found: ${betTransactionId}`);
    this.name = 'BetNotFoundError';
  }
}
