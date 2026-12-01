import { Processor, WorkerHost } from '@nestjs/bullmq';
import { HttpException } from '@nestjs/common';
import { DelayedError, Job } from 'bullmq';
import { EmailsService } from '../emails.service';

@Processor('emails')
export class EmailProcessor extends WorkerHost {
  constructor(private readonly emailsService: EmailsService) {
    super();
  }
  async process(job: Job<any>, token?: string) {
    if (job.name !== 'send-email') return;
    try {
      await this.emailsService.sendEmail(
        job.data.emailLogId,
        job.data.tenantId,
      );
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 429) {
        const response: any = error.getResponse();
        await job.moveToDelayed(
          Date.now() +
            Math.max(1, Number(response.retryAfter) || 60) * 1000 +
            1000,
          token,
        );
        throw new DelayedError();
      }
      throw error;
    }
  }
}
