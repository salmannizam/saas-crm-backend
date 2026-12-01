import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { FollowUpsController } from './follow-ups.controller';
import { FollowUpsService } from './follow-ups.service';
import { FollowUp, FollowUpSchema } from './schemas/follow-up.schema';
import { UsersModule } from '../users/users.module';
import { ActivitiesModule } from '../activities/activities.module';
import { Lead, LeadSchema } from '../leads/schemas/lead.schema';
import { Customer, CustomerSchema } from '../customers/schemas/customer.schema';
import { Deal, DealSchema } from '../deals/schemas/deal.schema';
import { Contact, ContactSchema } from '../contacts/schemas/contact.schema';
import { Task, TaskSchema } from '../tasks/schemas/task.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FollowUp.name, schema: FollowUpSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Deal.name, schema: DealSchema },
      { name: Contact.name, schema: ContactSchema },
      { name: Task.name, schema: TaskSchema },
    ]),
    UsersModule,
    ActivitiesModule,
  ],
  controllers: [FollowUpsController],
  providers: [FollowUpsService],
  exports: [FollowUpsService],
})
export class FollowUpsModule {}
