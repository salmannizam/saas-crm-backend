import { Module } from '@nestjs/common';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { MongooseModule } from '@nestjs/mongoose';
import { Customer, CustomerSchema } from './schemas/customer.schema';
import { UsersModule } from '../users/users.module';
import { WorkspaceCustomizationModule } from '../customization/workspace-customization';
import { Contact, ContactSchema } from '../contacts/schemas/contact.schema';
import { Deal, DealSchema } from '../deals/schemas/deal.schema';
import { Task, TaskSchema } from '../tasks/schemas/task.schema';
import { Invoice, InvoiceSchema } from '../invoices/schemas/invoice.schema';
import {
  Quotation,
  QuotationSchema,
} from '../quotations/schemas/quotation.schema';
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

import {
  ClinicAppointment,
  ClinicAppointmentSchema,
} from '../industry/schemas/clinic-appointment.schema';
import {
  BuyerRequirement,
  BuyerRequirementSchema,
} from '../industry/schemas/buyer-requirement.schema';
import {
  SiteVisit,
  SiteVisitSchema,
} from '../industry/schemas/site-visit.schema';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Customer.name, schema: CustomerSchema },
      { name: Contact.name, schema: ContactSchema },
      { name: Deal.name, schema: DealSchema },
      { name: Task.name, schema: TaskSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: Quotation.name, schema: QuotationSchema },
      { name: FollowUp.name, schema: FollowUpSchema },
      { name: Activity.name, schema: ActivitySchema },
      { name: Note.name, schema: NoteSchema },
      { name: Comment.name, schema: CommentSchema },
      { name: File.name, schema: FileSchema },
    ]),
    MongooseModule.forFeature([
      { name: ClinicAppointment.name, schema: ClinicAppointmentSchema },
      { name: BuyerRequirement.name, schema: BuyerRequirementSchema },
      { name: SiteVisit.name, schema: SiteVisitSchema },
    ]),
    AuditLogsModule,
    UsersModule,
    WorkspaceCustomizationModule,
  ],
  controllers: [CustomersController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
