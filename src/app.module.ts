import { Module, ValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health/health.controller';
import { WalletModule } from './wallet/wallet.module';

@Module({
  imports: [PrismaModule, WalletModule],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
        exceptionFactory: (errors) => {
          const firstError = errors[0];
          const message = firstError.constraints
            ? Object.values(firstError.constraints)[0]
            : 'Validation failed';
          const { BadRequestException } = require('@nestjs/common');
          return new BadRequestException({
            error: 'VALIDATION_ERROR',
            message,
          });
        },
      }),
    },
  ],
})
export class AppModule {}
