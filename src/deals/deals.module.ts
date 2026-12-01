import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { Module } from '@nestjs/common';
import { DealsService } from './deals.service';
import { DealsController } from './deals.controller';
import { MongooseModule } from '@nestjs/mongoose';
import { Deal, DealSchema } from './schemas/deal.schema';
import { UsersModule } from '../users/users.module';
import { ActivitiesModule } from '../activities/activities.module';
import { WorkspaceCustomizationModule } from '../customization/workspace-customization';
import { CustomersModule } from '../customers/customers.module';

@Module({
  imports: [
    AuditLogsModule,
    MongooseModule.forFeature([{ name: Deal.name, schema: DealSchema }]),
    UsersModule,
    ActivitiesModule,
    WorkspaceCustomizationModule,
    CustomersModule,
  ],
  providers: [DealsService],
  controllers: [DealsController],
  exports: [DealsService],
})
export class DealsModule {}
