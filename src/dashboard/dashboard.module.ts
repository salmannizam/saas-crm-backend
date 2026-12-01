import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { Lead, LeadSchema } from '../leads/schemas/lead.schema';
import { Deal, DealSchema } from '../deals/schemas/deal.schema';
import {
  Activity,
  ActivitySchema,
} from '../activities/schemas/activity.schema';
import { Task, TaskSchema } from '../tasks/schemas/task.schema';
import { Customer, CustomerSchema } from '../customers/schemas/customer.schema';
import { UsersModule } from '../users/users.module';
import { WorkspaceCustomizationModule } from '../customization/workspace-customization';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Lead.name, schema: LeadSchema },
      { name: Deal.name, schema: DealSchema },
      { name: Activity.name, schema: ActivitySchema },
      { name: Task.name, schema: TaskSchema },
      { name: Customer.name, schema: CustomerSchema },
    ]),
    UsersModule,
    WorkspaceCustomizationModule,
  ],
  controllers: [DashboardController],
  providers: [DashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
