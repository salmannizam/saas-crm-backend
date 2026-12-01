import { requiresSubscription } from '../subscriptions/subscription-policy';
import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Connection } from 'mongoose';
import { PaymentGatewaysService } from '../subscriptions/payment-gateways.service';
import { StorageService } from '../storage/storage.service';

@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectQueue('emails') private readonly emailQueue: Queue,
    @InjectQueue('notifications') private readonly notificationsQueue: Queue,
    @InjectQueue('billing') private readonly billingQueue: Queue,
    @InjectQueue('task-reminders') private readonly reminderQueue: Queue,
    private readonly storage: StorageService,
    @Inject(PaymentGatewaysService)
    private readonly paymentProvider: PaymentGatewaysService,
  ) {}

  @Get('live')
  live() {
    return { success: true, status: 'live' };
  }

  @Get('ready')
  async ready() {
    const checks = await Promise.all([
      this.check('mongodb', () => this.connection.db!.admin().ping()),
      this.check(
        'redis_queues',
        async () => {
          return Promise.all(
            [
              this.emailQueue,
              this.notificationsQueue,
              this.billingQueue,
              this.reminderQueue,
            ].map(async (queue, index) => {
              const client = await queue.client;
              await (client as any).ping();
              const counts = await queue.getJobCounts(
                'waiting',
                'active',
                'delayed',
                'failed',
              );
              const name = [
                'emails',
                'notifications',
                'billing',
                'task-reminders',
              ][index];
              const workersRequired =
                process.env.NODE_ENV === 'production' &&
                name !== 'notifications';
              const workers =
                name === 'notifications' ? null : await queue.getWorkersCount();
              const paused = await queue.isPaused();
              if (workersRequired && (!workers || paused))
                throw new Error('Required worker unavailable');
              return { queue: name, counts, workers, workersRequired, paused };
            }),
          );
        },
        true,
      ),
      this.check('object_storage', () => this.storage.check()),
    ]);
    const billingRequired = requiresSubscription();
    const billing = (await this.paymentProvider.isConfigured())
      ? 'configured'
      : 'not_configured';
    const requiredFailed =
      checks.some((check) => check.status !== 'ok') ||
      (billingRequired && billing !== 'configured');
    const result = {
      success: !requiredFailed,
      status: requiredFailed ? 'not_ready' : 'ready',
      dependencies: {
        identityDatabase: checks[0],
        controlPlaneDatabase: checks[0],
        productDatabase: checks[0],
        queues: checks[1],
        objectStorage: checks[2],
        billingProvider: { status: billing, required: billingRequired },
      },
    };
    if (requiredFailed)
      throw new HttpException(
        {
          code: 'HEALTH_CHECK_FAILED',
          message: 'One or more required services are unavailable',
          details: result.dependencies,
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    return result;
  }

  private async check(
    name: string,
    operation: () => Promise<unknown>,
    includeMetrics = false,
  ) {
    let timer: NodeJS.Timeout | undefined;
    try {
      const result = await Promise.race([
        operation(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), 2500);
        }),
      ]);
      return {
        name,
        status: 'ok' as const,
        ...(includeMetrics ? { queues: result } : {}),
      };
    } catch {
      return { name, status: 'unavailable' as const };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
