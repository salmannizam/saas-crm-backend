import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Account, AccountSchema } from './schemas/account.schema';
import { IdentityService } from './identity.service';
import { Session, SessionSchema } from './schemas/session.schema';
import {
  AccountSecurityEvent,
  AccountSecurityEventSchema,
} from './schemas/security-event.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Account.name, schema: AccountSchema },
      { name: Session.name, schema: SessionSchema },
      { name: AccountSecurityEvent.name, schema: AccountSecurityEventSchema },
    ]),
  ],
  providers: [IdentityService],
  exports: [IdentityService, MongooseModule],
})
export class IdentityModule {}
