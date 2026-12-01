import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { NotesService } from './notes.service';
import { CreateNoteDto } from './dto/create-note.dto';
import { UpdateNoteDto } from './dto/update-note.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { MODULES } from 'src/common/constants/modules';

@Controller('notes')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.NOTES)
export class NotesController {
  constructor(private readonly notesService: NotesService) {}

  @Permissions(PERMISSIONS.NOTE_CREATE)
  @Post()
  create(@Body() dto: CreateNoteDto, @Req() req: any) {
    return this.notesService.create(dto, req.user.userId);
  }

  @Permissions(PERMISSIONS.NOTE_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.notesService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.NOTE_VIEW)
  @Get('entity/:entityType/:entityId')
  findByEntity(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Req() req: any,
  ) {
    return this.notesService.findByEntity(entityType, entityId, req.user);
  }

  @Permissions(PERMISSIONS.NOTE_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.notesService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.NOTE_UPDATE)
  @Put(':id')
  update(@Param('id') id: string, @Body() dto: UpdateNoteDto, @Req() req: any) {
    return this.notesService.update(id, dto, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.NOTE_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.notesService.delete(id, req.user);
  }
}
