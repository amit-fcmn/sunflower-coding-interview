export class WalletNotFoundError extends Error {
  constructor(currency: string) {
    super(`Wallet not found for currency ${currency}`);
    this.name = 'WalletNotFoundError';
  }
}
