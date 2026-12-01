import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CustomersModule } from '../customers/customers.module';
import { ActivitiesModule } from '../activities/activities.module';
import { TasksModule } from '../tasks/tasks.module';
import { UsersModule } from '../users/users.module';
import { WorkspaceCustomizationModule } from '../customization/workspace-customization';
import { IndustryController } from './industry.controller';
import { IndustryService } from './industry.service';
import {
  ClinicAvailability,
  ClinicAvailabilitySchema,
} from './schemas/clinic-availability.schema';
import {
  ClinicAppointment,
  ClinicAppointmentSchema,
} from './schemas/clinic-appointment.schema';
import { Property, PropertySchema } from './schemas/property.schema';
import {
  BuyerRequirement,
  BuyerRequirementSchema,
} from './schemas/buyer-requirement.schema';
import { SiteVisit, SiteVisitSchema } from './schemas/site-visit.schema';
import { BookingLock, BookingLockSchema } from './schemas/booking-lock.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: BookingLock.name, schema: BookingLockSchema },
      { name: ClinicAvailability.name, schema: ClinicAvailabilitySchema },
      { name: ClinicAppointment.name, schema: ClinicAppointmentSchema },
      { name: Property.name, schema: PropertySchema },
      { name: BuyerRequirement.name, schema: BuyerRequirementSchema },
      { name: SiteVisit.name, schema: SiteVisitSchema },
    ]),
    CustomersModule,
    TasksModule,
    UsersModule,
    WorkspaceCustomizationModule,
    ActivitiesModule,
  ],
  controllers: [IndustryController],
  providers: [IndustryService],
})
export class IndustryModule {}
