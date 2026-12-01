import {
  Controller,
  Delete,
  Get,
  Param,
  Query,
  UseGuards,
  Post,
  UploadedFile,
  UseInterceptors,
  Body,
  Req,
  ParseFilePipe,
  MaxFileSizeValidator,
} from '@nestjs/common';
import { UploadTypeValidator } from './upload-type.validator';
import { FileInterceptor } from '@nestjs/platform-express';
import { FilesService } from './files.service';
import { UploadFileDto } from './dto/upload-file.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { Permissions } from '../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../common/constants/permissions';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { MODULES } from 'src/common/constants/modules';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';

@Controller('files')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.FILES)
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Permissions(PERMISSIONS.FILE_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.filesService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.FILE_VIEW)
  @Get('entity/:entityType/:entityId')
  findByEntity(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Req() req: any,
  ) {
    return this.filesService.findByEntity(entityType, entityId, req.user);
  }

  @Permissions(PERMISSIONS.FILE_VIEW)
  @Get('storage-used')
  getStorageUsed(@Req() req: any) {
    return this.filesService.getStorageUsed(req.user.userId);
  }

  @Permissions(PERMISSIONS.FILE_VIEW)
  @Get(':id/download')
  getDownloadUrl(@Param('id') id: string, @Req() req: any) {
    return this.filesService.getDownloadUrl(id, req.user);
  }

  @Permissions(PERMISSIONS.FILE_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.filesService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.FILE_CREATE)
  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 10 },
    }),
  )
  upload(
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: 10 * 1024 * 1024 }), // 10MB
          new UploadTypeValidator(),
        ],
      }),
    )
    file: any,
    @Body() dto: UploadFileDto,
    @Req() req: any,
  ) {
    return this.filesService.upload(file, dto, req.user.userId);
  }

  @Permissions(PERMISSIONS.FILE_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.filesService.delete(id, req.user);
  }
}
