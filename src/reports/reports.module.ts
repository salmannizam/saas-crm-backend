import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Customer,
  CustomerSchema,
} from 'src/customers/schemas/customer.schema';
import { Deal, DealSchema } from 'src/deals/schemas/deal.schema';
import { Lead, LeadSchema } from 'src/leads/schemas/lead.schema';
import { Task, TaskSchema } from 'src/tasks/schemas/task.schema';
import { UsersModule } from 'src/users/users.module';
import { WorkspaceCustomizationModule } from '../customization/workspace-customization';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Lead.name, schema: LeadSchema },
      { name: Deal.name, schema: DealSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Task.name, schema: TaskSchema },
    ]),
    UsersModule,
    WorkspaceCustomizationModule,
  ],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
