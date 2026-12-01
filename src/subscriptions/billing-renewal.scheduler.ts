import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class BillingRenewalScheduler implements OnModuleInit {
  constructor(@InjectQueue('billing') private readonly billingQueue: Queue) {}
  async onModuleInit() {
    await this.billingQueue.add(
      'process-renewals',
      {},
      {
        jobId: 'billing-renewals-hourly',
        repeat: { every: 60 * 60 * 1000 },
        removeOnComplete: 24,
        removeOnFail: 100,
      },
    );
  }
}
