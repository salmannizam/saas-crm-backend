import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { Module } from '@nestjs/common';
import { LeadsController } from './leads.controller';
import { LeadsService } from './leads.service';
import { MongooseModule } from '@nestjs/mongoose';
import { Lead, LeadSchema } from './schemas/lead.schema';
import { CustomersModule } from '../customers/customers.module';
import { ActivitiesModule } from '../activities/activities.module';
import { UsersModule } from '../users/users.module';
import { WorkspaceCustomizationModule } from '../customization/workspace-customization';
import { Customer, CustomerSchema } from '../customers/schemas/customer.schema';
import { Deal, DealSchema } from '../deals/schemas/deal.schema';
import { Task, TaskSchema } from '../tasks/schemas/task.schema';
import {
  FollowUp,
  FollowUpSchema,
} from '../follow-ups/schemas/follow-up.schema';
import {
  Activity,
  ActivitySchema,
} from '../activities/schemas/activity.schema';
import { Note, NoteSchema } from '../notes/schemas/note.schema';
import { Comment, CommentSchema } from '../comments/schemas/comment.schema';
import { File, FileSchema } from '../files/schemas/file.schema';

@Module({
  imports: [
    AuditLogsModule,
    MongooseModule.forFeature([
      { name: Lead.name, schema: LeadSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Deal.name, schema: DealSchema },
      { name: Task.name, schema: TaskSchema },
      { name: FollowUp.name, schema: FollowUpSchema },
      { name: Activity.name, schema: ActivitySchema },
      { name: Note.name, schema: NoteSchema },
      { name: Comment.name, schema: CommentSchema },
      { name: File.name, schema: FileSchema },
    ]),
    CustomersModule,
    ActivitiesModule,
    UsersModule,
    WorkspaceCustomizationModule,
  ],
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class LeadsModule {}
