import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { SubscriptionsService } from './subscriptions.service';

@Processor('billing')
export class BillingRenewalProcessor extends WorkerHost {
  constructor(private readonly subscriptionsService: SubscriptionsService) {
    super();
  }
  async process(job: Job) {
    if (job.name !== 'process-renewals') return null;
    return this.subscriptionsService.processRenewals();
  }
}
