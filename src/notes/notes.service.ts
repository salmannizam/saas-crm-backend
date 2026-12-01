import { hasCompanyRecordAccess } from '../common/security/record-access';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Note, NoteDocument } from './schemas/note.schema';
import { CreateNoteDto } from './dto/create-note.dto';
import { UpdateNoteDto } from './dto/update-note.dto';
import { UsersService } from '../users/users.service';

@Injectable()
export class NotesService {
  constructor(
    @InjectModel(Note.name)
    private noteModel: Model<NoteDocument>,
    private usersService: UsersService,
  ) {}

  async create(data: CreateNoteDto, userId: string) {
    const note = await this.noteModel.create({
      content: data.content,
      entityId: new Types.ObjectId(data.entityId),
      entityType: data.entityType.toUpperCase(),
      createdBy: new Types.ObjectId(userId),
    });

    return {
      success: true,
      message: 'Note created successfully',
      data: note,
    };
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 50,
      entityType,
      entityId,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;

    const filter: any = {};

    // Hierarchy filter
    if (hasCompanyRecordAccess(currentUser)) {
      // Company record access; tenant and office filters still apply
    } else if (currentUser?.canViewHierarchy) {
      const subordinateIds = await this.usersService.getSubordinateIds(
        currentUser.userId,
      );
      const allowedIds = [currentUser.userId, ...subordinateIds];
      filter.createdBy = {
        $in: allowedIds.map((id: string) => new Types.ObjectId(id)),
      };
    } else if (currentUser) {
      filter.createdBy = new Types.ObjectId(currentUser.userId);
    }

    if (entityType) filter.entityType = entityType.toUpperCase();
    if (entityId) filter.entityId = new Types.ObjectId(entityId);

    if (search) {
      filter.content = { $regex: literalSearch(search), $options: 'i' };
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.noteModel
        .find(filter)
        .populate('createdBy', 'firstName lastName email')
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.noteModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data,
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: string, currentUser?: any) {
    const note = await this.noteModel
      .findById(id)
      .populate('createdBy', 'firstName lastName email')
      .exec();

    if (!note) {
      throw new NotFoundException('Note not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner = note.createdBy?._id?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException('You do not have access to this note');
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const createdById = note.createdBy?._id?.toString();

        if (!subordinateIds.includes(createdById)) {
          throw new ForbiddenException('You do not have access to this note');
        }
      }
    }

    return {
      success: true,
      data: note,
    };
  }

  async update(
    id: string,
    data: UpdateNoteDto,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    await this.findOne(id, currentUser);

    const updateData: any = { ...data, updatedAt: new Date() };
    if (data.entityId) updateData.entityId = new Types.ObjectId(data.entityId);
    if (data.entityType) updateData.entityType = data.entityType.toUpperCase();

    const note = await this.noteModel
      .findByIdAndUpdate(id, updateData, { returnDocument: 'after' })
      .populate('createdBy', 'firstName lastName email');

    if (!note) {
      throw new NotFoundException('Note not found');
    }

    return {
      success: true,
      message: 'Note updated successfully',
      data: note,
    };
  }

  async delete(id: string, currentUser?: any) {
    const note = await this.noteModel.findById(id);

    if (!note) {
      throw new NotFoundException('Note not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner = note.createdBy?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to delete this note',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const createdById = note.createdBy?.toString();

        if (!subordinateIds.includes(createdById)) {
          throw new ForbiddenException(
            'You do not have access to delete this note',
          );
        }
      }
    }

    await this.noteModel.findByIdAndDelete(id);

    return {
      success: true,
      message: 'Note deleted successfully',
    };
  }

  // Get notes for a specific entity
  async findByEntity(entityType: string, entityId: string, currentUser?: any) {
    return this.findAll({ entityType, entityId, limit: 100 }, currentUser);
  }
}
