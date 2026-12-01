import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ContactsService } from './contacts.service';
import { CreateContactDto } from './dto/create-contact.dto';
import { UpdateContactDto } from './dto/update-contact.dto';
import { MergeContactsDto } from './dto/merge-contacts.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { MODULES } from 'src/common/constants/modules';

@Controller('contacts')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.CONTACTS)
export class ContactsController {
  constructor(private contactsService: ContactsService) {}

  @Permissions(PERMISSIONS.CONTACT_CREATE)
  @Post()
  create(@Body() dto: CreateContactDto, @Req() req: any) {
    return this.contactsService.create(dto, req.user);
  }

  @Permissions(PERMISSIONS.CONTACT_VIEW)
  @Get('duplicates')
  findDuplicates(@Req() req: any) {
    return this.contactsService.findDuplicates(req.user);
  }

  @Permissions(PERMISSIONS.CONTACT_UPDATE)
  @Post('merge')
  merge(@Body() dto: MergeContactsDto, @Req() req: any) {
    return this.contactsService.mergeContacts(
      dto.masterId,
      dto.duplicateIds,
      req.user,
    );
  }

  @Permissions(PERMISSIONS.CONTACT_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.contactsService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.CONTACT_EXPORT)
  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="contacts.csv"')
  exportCsv(@Req() req: any, @Query() query: any) {
    return this.contactsService.exportCsv(req.user, query);
  }

  @Permissions(PERMISSIONS.CONTACT_VIEW)
  @Get('customer/:customerId')
  findByCustomer(@Param('customerId') customerId: string, @Req() req: any) {
    return this.contactsService.findByCustomer(customerId, req.user);
  }

  @Permissions(PERMISSIONS.CONTACT_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.contactsService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.CONTACT_UPDATE)
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateContactDto,
    @Req() req: any,
  ) {
    return this.contactsService.update(id, dto, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.CONTACT_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.contactsService.delete(id, req.user.userId, req.user);
  }
}
