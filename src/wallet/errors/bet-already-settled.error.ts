export class BetAlreadySettledError extends Error {
  constructor(betTransactionId: string) {
    super(`Bet transaction ${betTransactionId} has already been settled`);
    this.name = 'BetAlreadySettledError';
  }
}
