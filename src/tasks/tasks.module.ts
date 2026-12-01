import { BullModule } from '@nestjs/bullmq';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { TaskRemindersProcessor } from './task-reminders.processor';
import { NotificationsModule } from '../notifications/notifications.module';
import { Module } from '@nestjs/common';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { MongooseModule } from '@nestjs/mongoose';
import { Task, TaskSchema } from './schemas/task.schema';
import { UsersModule } from '../users/users.module';
import { ActivitiesModule } from '../activities/activities.module';
import { Lead, LeadSchema } from '../leads/schemas/lead.schema';
import { Customer, CustomerSchema } from '../customers/schemas/customer.schema';
import { Deal, DealSchema } from '../deals/schemas/deal.schema';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';

@Module({
  imports: [
    AuditLogsModule,
    NotificationsModule,
    BullModule.registerQueue({ name: 'task-reminders' }),
    MongooseModule.forFeature([
      { name: Task.name, schema: TaskSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Deal.name, schema: DealSchema },
    ]),
    UsersModule,
    ActivitiesModule,
  ],
  controllers: [TasksController],
  providers: [TasksService, TaskRemindersProcessor],
  exports: [TasksService],
})
export class TasksModule {}
