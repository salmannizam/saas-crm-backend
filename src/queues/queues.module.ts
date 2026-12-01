import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const configuredPort = Number(config.get<string>('REDIS_PORT'));
        const port =
          Number.isInteger(configuredPort) &&
          configuredPort > 0 &&
          configuredPort < 65536
            ? configuredPort
            : 6379;
        const password = config.get<string>('REDIS_PASSWORD');
        const tls = config.get<string>('REDIS_TLS') === 'true';
        return {
          connection: {
            host: config.get<string>('REDIS_HOST') || '127.0.0.1',
            port,
            ...(password ? { password } : {}),
            ...(tls ? { tls: {} } : {}),
          },
        };
      },
    }),
  ],
  exports: [BullModule],
})
export class QueuesModule {}
