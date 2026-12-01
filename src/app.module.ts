import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RolesModule } from './roles/roles.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { TasksModule } from './tasks/tasks.module';
import { DealsModule } from './deals/deals.module';
import { CustomersModule } from './customers/customers.module';
import { LeadsModule } from './leads/leads.module';
import { JobsModule } from './jobs/jobs.module';
import { QueuesModule } from './queues/queues.module';
import { ActivitiesModule } from './activities/activities.module';
import { AuditLogsModule } from './audit-logs/audit-logs.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ContactsModule } from './contacts/contacts.module';
import { NotesModule } from './notes/notes.module';
import { FollowUpsModule } from './follow-ups/follow-ups.module';
import { QuotationsModule } from './quotations/quotations.module';
import { InvoicesModule } from './invoices/invoices.module';
import { ReportsModule } from './reports/reports.module';
import { FilesModule } from './files/files.module';
import { SettingsModule } from './settings/settings.module';
import { StorageModule } from './storage/storage.module';
import { TagsModule } from './tags/tags.module';
import { CommentsModule } from './comments/comments.module';
import { SavedFiltersModule } from './saved-filters/saved-filters.module';
import { EmailsModule } from './emails/emails.module';

import databaseConfig from './config/database.config';
import { IntegrationsModule } from './integrations/integrations.module';
import { DatabaseModule } from './database/database.module';
import { IdentityModule } from './identity/identity.module';
import { TenantsModule } from './tenants/tenants.module';
import { TenantContextModule } from './common/tenancy/tenant-context.module';
import { installTenantIsolation } from './common/tenancy/tenant-isolation.plugin';
import { OfficesModule } from './offices/offices.module';
import { CatalogModule } from './catalog/catalog.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { PlatformModule } from './platform/platform.module';
import { SecurityModule } from './common/security/security.module';
import { HealthModule } from './health/health.module';
import { IndustryModule } from './industry/industry.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig],
    }),

    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        uri: configService.get<string>('mongodb.uri'),
        connectionFactory: (connection) => {
          installTenantIsolation(connection);
          return connection;
        },
      }),
    }),
    DatabaseModule,
    IdentityModule,
    TenantsModule,
    OfficesModule,
    CatalogModule,
    SubscriptionsModule,
    PlatformModule,
    SecurityModule,
    HealthModule,
    IndustryModule,
    TenantContextModule,

    AuthModule,

    UsersModule,

    RolesModule,

    ActivitiesModule,

    AuditLogsModule,

    NotificationsModule,

    QueuesModule,

    JobsModule,

    LeadsModule,

    CustomersModule,

    DealsModule,

    TasksModule,

    DashboardModule,

    ContactsModule,

    NotesModule,

    FollowUpsModule,

    QuotationsModule,

    InvoicesModule,

    ReportsModule,

    FilesModule,

    SettingsModule,

    StorageModule,

    TagsModule,

    CommentsModule,

    SavedFiltersModule,

    EmailsModule,

    IntegrationsModule,
  ],
})
export class AppModule {}
