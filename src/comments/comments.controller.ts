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
import { CommentsService } from './comments.service';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { ModuleEnabledGuard } from 'src/common/guards/module.guard';
import { ModuleEnabled } from 'src/common/decorators/module.decorator';
import { MODULES } from 'src/common/constants/modules';
import { PERMISSIONS } from 'src/common/constants/permissions';
import { Permissions } from 'src/common/decorators/permissions.decorator';

@Controller('comments')
@UseGuards(JwtAuthGuard, PermissionsGuard, ModuleEnabledGuard)
@ModuleEnabled(MODULES.COMMENTS)
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) {}

  @Permissions(PERMISSIONS.COMMENT_CREATE)
  @Post()
  create(@Body() dto: CreateCommentDto, @Req() req: any) {
    return this.commentsService.create(dto, req.user.userId);
  }

  @Permissions(PERMISSIONS.COMMENT_VIEW)
  @Get()
  findAll(@Query() query: any, @Req() req: any) {
    return this.commentsService.findAll(query, req.user);
  }

  @Permissions(PERMISSIONS.COMMENT_VIEW)
  @Get('entity/:entityType/:entityId')
  findByEntity(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @Req() req: any,
  ) {
    return this.commentsService.findByEntity(entityType, entityId, req.user);
  }

  @Permissions(PERMISSIONS.COMMENT_VIEW)
  @Get(':id/replies')
  findReplies(@Param('id') id: string, @Req() req: any) {
    return this.commentsService.findReplies(id, req.user);
  }

  @Permissions(PERMISSIONS.COMMENT_VIEW)
  @Get(':id')
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.commentsService.findOne(id, req.user);
  }

  @Permissions(PERMISSIONS.COMMENT_UPDATE)
  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCommentDto,
    @Req() req: any,
  ) {
    return this.commentsService.update(id, dto, req.user.userId, req.user);
  }

  @Permissions(PERMISSIONS.COMMENT_DELETE)
  @Delete(':id')
  delete(@Param('id') id: string, @Req() req: any) {
    return this.commentsService.delete(id, req.user);
  }
}
