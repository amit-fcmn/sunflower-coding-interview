export class InsufficientBalanceError extends Error {
  constructor() {
    super('Wallet balance is insufficient for this withdrawal');
    this.name = 'InsufficientBalanceError';
  }
}
