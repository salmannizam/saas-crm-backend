import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ContactsController } from './contacts.controller';
import { ContactsService } from './contacts.service';
import { Contact, ContactSchema } from './schemas/contact.schema';
import { UsersModule } from '../users/users.module';
import { CustomersModule } from '../customers/customers.module';
import { ActivitiesModule } from '../activities/activities.module';
import { WorkspaceCustomizationModule } from '../customization/workspace-customization';
import {
  Activity,
  ActivitySchema,
} from '../activities/schemas/activity.schema';
import { Note, NoteSchema } from '../notes/schemas/note.schema';
import { Comment, CommentSchema } from '../comments/schemas/comment.schema';
import { File, FileSchema } from '../files/schemas/file.schema';
import {
  FollowUp,
  FollowUpSchema,
} from '../follow-ups/schemas/follow-up.schema';

@Module({
  imports: [
    AuditLogsModule,
    MongooseModule.forFeature([
      { name: Contact.name, schema: ContactSchema },
      { name: Activity.name, schema: ActivitySchema },
      { name: Note.name, schema: NoteSchema },
      { name: Comment.name, schema: CommentSchema },
      { name: File.name, schema: FileSchema },
      { name: FollowUp.name, schema: FollowUpSchema },
    ]),
    UsersModule,
    CustomersModule,
    ActivitiesModule,
    WorkspaceCustomizationModule,
  ],
  controllers: [ContactsController],
  providers: [ContactsService],
  exports: [ContactsService],
})
export class ContactsModule {}
