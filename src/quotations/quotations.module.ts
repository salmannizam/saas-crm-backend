import { CatalogItemsService } from './catalog-items.service';
import { CatalogItemsController } from './catalog-items.controller';
import { CatalogItem, CatalogItemSchema } from './schemas/catalog-item.schema';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { QuotationsController } from './quotations.controller';
import { QuotationsService } from './quotations.service';
import { Quotation, QuotationSchema } from './schemas/quotation.schema';
import { UsersModule } from '../users/users.module';
import { ActivitiesModule } from '../activities/activities.module';

@Module({
  imports: [
    AuditLogsModule,
    MongooseModule.forFeature([
      { name: CatalogItem.name, schema: CatalogItemSchema },
      { name: Quotation.name, schema: QuotationSchema },
    ]),
    UsersModule,
    ActivitiesModule,
  ],
  controllers: [CatalogItemsController, QuotationsController],
  providers: [QuotationsService, CatalogItemsService],
  exports: [QuotationsService],
})
export class QuotationsModule {}
