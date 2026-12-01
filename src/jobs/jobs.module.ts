import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'emails',
    }),

    BullModule.registerQueue({
      name: 'notifications',
    }),
    BullModule.registerQueue({
      name: 'billing',
    }),
    BullModule.registerQueue({ name: 'task-reminders' }),
  ],
  exports: [BullModule],
})
export class JobsModule {}
