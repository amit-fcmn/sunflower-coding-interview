import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';
import { RedisWalletCache } from './redis-wallet-cache.service';
import { WalletExceptionFilter } from './filters/wallet-exception.filter';

@Module({
  controllers: [WalletController],
  providers: [
    WalletService,
    RedisWalletCache,
    {
      provide: APP_FILTER,
      useClass: WalletExceptionFilter,
    },
  ],
})
export class WalletModule {}
