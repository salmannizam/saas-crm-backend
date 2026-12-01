import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  ModuleEnabled,
  ModuleSources,
} from '../common/decorators/module.decorator';
import { Permissions } from '../common/decorators/permissions.decorator';
import { ModuleEnabledGuard } from '../common/guards/module.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { IndustryService } from './industry.service';
import {
  ClinicAvailabilityDto,
  RepairAppointmentFollowUpDto,
  CreateClinicAppointmentDto,
  RescheduleClinicAppointmentDto,
  UpdateClinicAppointmentStatusDto,
} from './dto/clinic-appointment.dto';
import {
  BuyerRequirementDto,
  UpdateBuyerRequirementDto,
  UpdatePropertyDto,
  RescheduleSiteVisitDto,
  CreatePropertyDto,
  SiteVisitDto,
  UpdatePropertyStatusDto,
  UpdateVisitStatusDto,
} from './dto/property.dto';

@Controller('industry')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled('INDUSTRY')
export class IndustryController {
  constructor(private readonly industry: IndustryService) {}

  @Get('clinic/availability/:practitionerId')
  @Permissions('appointment.view')
  getAvailability(@Param('practitionerId') id: string, @Req() req: any) {
    return this.industry.getAvailability(id, req.user);
  }

  @Get('clinic/practitioners')
  @Permissions('appointment.view')
  practitioners(@Req() req: any) {
    return this.industry.listPractitioners(req.user);
  }

  @Put('clinic/availability')
  @Permissions('appointment.update')
  setAvailability(@Body() body: ClinicAvailabilityDto, @Req() req: any) {
    return this.industry.setAvailability(body, req.user);
  }

  @Get('clinic/appointments')
  @Permissions('appointment.view')
  appointments(@Query() query: any, @Req() req: any) {
    return this.industry.listAppointments(query, req.user);
  }

  @Post('clinic/appointments')
  @Permissions('appointment.create')
  createAppointment(@Body() body: CreateClinicAppointmentDto, @Req() req: any) {
    return this.industry.createAppointment(body, req.user);
  }

  @Get('clinic/appointments/:id/follow-up-repair')
  @Permissions('appointment.update')
  @ModuleSources({ module: 'TASKS', permission: 'task.view' })
  previewFollowUpRepair(@Param('id') id: string, @Req() req: any) {
    return this.industry.previewFollowUpRepair(id, req.user);
  }

  @Post('clinic/appointments/:id/follow-up-repair')
  @Permissions('appointment.update')
  @ModuleSources(
    { module: 'TASKS', permission: 'task.view' },
    { module: 'TASKS', permission: 'task.create' },
  )
  repairFollowUp(
    @Param('id') id: string,
    @Body() body: RepairAppointmentFollowUpDto,
    @Req() req: any,
  ) {
    return this.industry.repairFollowUp(id, body, req.user);
  }

  @Patch('clinic/appointments/:id/reschedule')
  @Permissions('appointment.update')
  reschedule(
    @Param('id') id: string,
    @Body() body: RescheduleClinicAppointmentDto,
    @Req() req: any,
  ) {
    return this.industry.rescheduleAppointment(id, body, req.user);
  }

  @Patch('clinic/appointments/:id/status')
  @Permissions('appointment.update')
  appointmentStatus(
    @Param('id') id: string,
    @Body() body: UpdateClinicAppointmentStatusDto,
    @Req() req: any,
  ) {
    return this.industry.changeAppointmentStatus(id, body.status, req.user);
  }

  @Post('real-estate/properties')
  @Permissions('property.create')
  createProperty(@Body() body: CreatePropertyDto, @Req() req: any) {
    return this.industry.createProperty(body, req.user);
  }

  @Put('real-estate/properties/:id')
  @Permissions('property.update')
  updateProperty(
    @Param('id') id: string,
    @Body() body: UpdatePropertyDto,
    @Req() req: any,
  ) {
    return this.industry.updateProperty(id, body, req.user);
  }

  @Put('real-estate/buyer-requirements/:id')
  @Permissions('property.update')
  updateRequirement(
    @Param('id') id: string,
    @Body() body: UpdateBuyerRequirementDto,
    @Req() req: any,
  ) {
    return this.industry.updateBuyerRequirement(id, body, req.user);
  }

  @Patch('real-estate/site-visits/:id/reschedule')
  @Permissions('site_visit.update')
  rescheduleVisit(
    @Param('id') id: string,
    @Body() body: RescheduleSiteVisitDto,
    @Req() req: any,
  ) {
    return this.industry.rescheduleSiteVisit(id, body, req.user);
  }

  @Get('real-estate/properties')
  @Permissions('property.view')
  properties(@Query() query: any, @Req() req: any) {
    return this.industry.listProperties(query, req.user);
  }

  @Patch('real-estate/properties/:id/status')
  @Permissions('property.update')
  propertyStatus(
    @Param('id') id: string,
    @Body() body: UpdatePropertyStatusDto,
    @Req() req: any,
  ) {
    return this.industry.setPropertyStatus(id, body.status, req.user);
  }

  @Post('real-estate/buyer-requirements')
  @Permissions('property.create')
  createRequirement(@Body() body: BuyerRequirementDto, @Req() req: any) {
    return this.industry.createBuyerRequirement(body, req.user);
  }

  @Get('real-estate/buyer-requirements')
  @Permissions('property.view')
  buyerRequirements(@Req() req: any) {
    return this.industry.listBuyerRequirements(req.user);
  }

  @Get('real-estate/buyer-requirements/:id/matches')
  @Permissions('property.view')
  matches(@Param('id') id: string, @Req() req: any) {
    return this.industry.matchProperties(id, req.user);
  }

  @Post('real-estate/site-visits')
  @Permissions('site_visit.create')
  createSiteVisit(@Body() body: SiteVisitDto, @Req() req: any) {
    return this.industry.createSiteVisit(body, req.user);
  }

  @Get('real-estate/site-visits')
  @Permissions('site_visit.view')
  siteVisits(@Query() query: any, @Req() req: any) {
    return this.industry.listSiteVisits(query, req.user);
  }

  @Patch('real-estate/site-visits/:id/status')
  @Permissions('site_visit.update')
  siteVisitStatus(
    @Param('id') id: string,
    @Body() body: UpdateVisitStatusDto,
    @Req() req: any,
  ) {
    return this.industry.changeSiteVisitStatus(id, body.status, req.user);
  }
}
