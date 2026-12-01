import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { JobsModule } from '../jobs/jobs.module';
import { StorageModule } from '../storage/storage.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';

@Module({
  imports: [JobsModule, StorageModule, SubscriptionsModule],
  controllers: [HealthController],
})
export class HealthModule {}
