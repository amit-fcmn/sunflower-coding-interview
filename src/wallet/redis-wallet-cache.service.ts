import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

const BALANCE_TTL_SECONDS = 300;

@Injectable()
export class RedisWalletCache implements OnModuleDestroy {
  private readonly logger = new Logger(RedisWalletCache.name);
  private readonly client: Redis;
  private connected = true;

  constructor() {
    this.client = new Redis({
      host: process.env.REDIS_HOST ?? 'localhost',
      port: Number(process.env.REDIS_PORT ?? 6379),
      lazyConnect: true,
    });

    this.client.on('error', (err) => {
      if (this.connected) {
        this.logger.warn(`Redis error — degrading gracefully: ${err.message}`);
        this.connected = false;
      }
    });

    this.client.on('connect', () => {
      this.connected = true;
    });

    this.client.connect().catch((err) => {
      this.logger.warn(`Redis connect failed — cache disabled: ${err.message}`);
      this.connected = false;
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit().catch(() => undefined);
  }

  async setBalance(playerId: string, currency: string, balance: string): Promise<void> {
    if (!this.connected) return;
    try {
      await this.client.set(this.key(playerId, currency), balance, 'EX', BALANCE_TTL_SECONDS);
    } catch (err: unknown) {
      this.logger.warn(`Redis setBalance failed: ${(err as Error).message}`);
    }
  }

  async deleteBalance(playerId: string, currency: string): Promise<void> {
    if (!this.connected) return;
    try {
      await this.client.del(this.key(playerId, currency));
    } catch (err: unknown) {
      this.logger.warn(`Redis deleteBalance failed: ${(err as Error).message}`);
    }
  }

  private key(playerId: string, currency: string): string {
    return `wallet:balance:${playerId}:${currency}`;
  }
}
