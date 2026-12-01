import { Customer, CustomerSchema } from '../customers/schemas/customer.schema';
import { Contact, ContactSchema } from '../contacts/schemas/contact.schema';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BullModule } from '@nestjs/bullmq';

import { EmailsController } from './emails.controller';
import { EmailsService } from './emails.service';

import {
  EmailTemplate,
  EmailTemplateSchema,
} from './schemas/email-template.schema';

import { EmailLog, EmailLogSchema } from './schemas/email-log.schema';

import { EmailProcessor } from './processors/email.processor';
import { SettingsModule } from 'src/settings/settings.module';

@Module({
  imports: [
    SettingsModule,
    MongooseModule.forFeature([
      { name: Customer.name, schema: CustomerSchema },
      { name: Contact.name, schema: ContactSchema },
      {
        name: EmailTemplate.name,
        schema: EmailTemplateSchema,
      },
      {
        name: EmailLog.name,
        schema: EmailLogSchema,
      },
    ]),

    BullModule.registerQueue({
      name: 'emails',
    }),
  ],
  controllers: [EmailsController],
  providers: [EmailsService, EmailProcessor],
  exports: [EmailsService],
})
export class EmailsModule {}
