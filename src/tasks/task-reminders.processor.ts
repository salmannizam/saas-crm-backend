import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Connection, Model } from 'mongoose';
import { Job, Queue } from 'bullmq';
import { Tenant } from '../tenants/schemas/tenant.schema';
import { Task, TaskStatus } from './schemas/task.schema';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { isSubscribedModuleEnabled } from '../common/security/module-access';
import { runWithTenant } from '../common/tenancy/tenant-context';

@Injectable()
@Processor('task-reminders')
export class TaskRemindersProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(TaskRemindersProcessor.name);
  constructor(
    @InjectQueue('task-reminders') private readonly queue: Queue,
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    @InjectModel(Task.name) private readonly tasks: Model<Task>,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly subscriptions: SubscriptionsService,
  ) {
    super();
  }

  async onModuleInit() {
    await this.queue.add(
      'deliver-due-reminders',
      {},
      {
        jobId: 'task-reminders-minute',
        repeat: { every: 60_000 },
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 20,
        removeOnFail: 100,
      },
    );
  }

  private async canDeliver(tenantId: string): Promise<boolean> {
    // Recheck suspension inside the delivery transaction, not only when scanning tenants.
    if (!(await this.tenants.exists({ _id: tenantId, status: 'active' })))
      return false;
    // MongoDB sessions cannot run parallel operations inside a transaction.
    const features = await this.subscriptions.workspaceFeatures(tenantId);
    const tasksEnabled = await this.settings.isModuleEnabled('TASKS');
    const notificationsEnabled =
      await this.settings.isModuleEnabled('NOTIFICATIONS');
    return (
      tasksEnabled &&
      notificationsEnabled &&
      isSubscribedModuleEnabled('TASKS', features) &&
      isSubscribedModuleEnabled('NOTIFICATIONS', features)
    );
  }

  async process(_job: Job) {
    // A durable minute scan also catches reminders missed during worker downtime.
    for await (const tenant of this.tenants
      .find({ status: 'active' })
      .select('_id')
      .lean()
      .cursor()) {
      await runWithTenant(
        { tenantId: String(tenant._id), allOffices: true },
        async () => {
          // Paused access leaves reminders pending; restoring access resumes delivery.
          if (!(await this.canDeliver(String(tenant._id)))) return;
          const now = new Date();
          const due = {
            reminderAt: { $lte: now, $ne: null },
            reminderSentAt: null,
            status: { $in: [TaskStatus.OPEN, TaskStatus.IN_PROGRESS] },
            $or: [
              { reminderRetryAt: null },
              { reminderRetryAt: { $lte: now } },
            ],
          };
          // Bound each tenant's batch; outstanding reminders are picked up next minute.
          const tasks = await this.tasks
            .find(due)
            .select('_id reminderAt assignedTo')
            .sort({ reminderAt: 1 })
            .limit(100)
            .lean();
          for (const candidate of tasks) {
            try {
              await this.connection.transaction(async () => {
                if (!(await this.canDeliver(String(tenant._id)))) return;
                // Claim and notification commit together. Changed/deleted/completed tasks cannot deliver stale reminders.
                const task = await this.tasks.findOneAndUpdate(
                  {
                    ...due,
                    _id: candidate._id,
                    reminderAt: candidate.reminderAt,
                    assignedTo: candidate.assignedTo,
                  },
                  {
                    $set: { reminderSentAt: now },
                    $unset: { reminderLastError: 1, reminderRetryAt: 1 },
                  },
                  { returnDocument: 'after' },
                );
                if (!task) return;
                await this.notifications.create({
                  userId: String(task.assignedTo),
                  title: 'Task reminder',
                  message: `Reminder: ${task.title}`.slice(0, 2000),
                  redirectUrl: `/tasks/${task._id}`,
                });
              });
            } catch {
              await this.tasks.updateOne(
                {
                  _id: candidate._id,
                  reminderAt: candidate.reminderAt,
                  assignedTo: candidate.assignedTo,
                  reminderSentAt: null,
                },
                {
                  $set: {
                    reminderLastError:
                      'Notification delivery failed; retry scheduled',
                    reminderRetryAt: new Date(Date.now() + 5 * 60_000),
                  },
                  $inc: { reminderAttempts: 1 },
                },
              );
              this.logger.warn(
                JSON.stringify({
                  event: 'task_reminder_failed',
                  tenantId: String(tenant._id),
                  taskId: String(candidate._id),
                }),
              );
            }
          }
        },
      );
    }
  }
}
