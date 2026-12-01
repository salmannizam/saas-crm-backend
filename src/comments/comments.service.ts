import { hasCompanyRecordAccess } from '../common/security/record-access';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Comment, CommentDocument } from './schemas/comment.schema';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';
import { UsersService } from '../users/users.service';

@Injectable()
export class CommentsService {
  constructor(
    @InjectModel(Comment.name)
    private commentModel: Model<CommentDocument>,
    private usersService: UsersService,
  ) {}

  async create(data: CreateCommentDto, userId: string) {
    const comment = await this.commentModel.create({
      content: data.content.trim(),
      entityId: new Types.ObjectId(data.entityId),
      entityType: data.entityType.toUpperCase(),
      createdBy: new Types.ObjectId(userId),
      parentId: data.parentId ? new Types.ObjectId(data.parentId) : undefined,
    });

    return {
      success: true,
      message: 'Comment created successfully',
      data: comment,
    };
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 50,
      entityType,
      entityId,
      parentId,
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
    if (parentId) filter.parentId = new Types.ObjectId(parentId);

    if (search) {
      filter.content = { $regex: literalSearch(search), $options: 'i' };
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.commentModel
        .find(filter)
        .populate('createdBy', 'firstName lastName email')
        .populate('parentId', 'content createdBy createdAt')
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.commentModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data: {
        comments: data,
        meta: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
    };
  }

  async findOne(id: string, currentUser?: any) {
    const comment = await this.commentModel
      .findById(id)
      .populate('createdBy', 'firstName lastName email')
      .populate('parentId', 'content createdBy createdAt')
      .exec();

    if (!comment) {
      throw new NotFoundException('Comment not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner = comment.createdBy?._id?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException('You do not have access to this comment');
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const createdById = comment.createdBy?._id?.toString();

        if (!subordinateIds.includes(createdById)) {
          throw new ForbiddenException(
            'You do not have access to this comment',
          );
        }
      }
    }

    return {
      success: true,
      data: comment,
    };
  }

  async update(
    id: string,
    data: UpdateCommentDto,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    await this.findOne(id, currentUser);

    const updateData: any = { updatedAt: new Date() };
    if (data.content) updateData.content = data.content.trim();
    if (data.entityId) updateData.entityId = new Types.ObjectId(data.entityId);
    if (data.entityType) updateData.entityType = data.entityType.toUpperCase();
    if (data.parentId) updateData.parentId = new Types.ObjectId(data.parentId);

    const comment = await this.commentModel
      .findByIdAndUpdate(id, updateData, { returnDocument: 'after' })
      .populate('createdBy', 'firstName lastName email');

    if (!comment) {
      throw new NotFoundException('Comment not found');
    }

    return {
      success: true,
      message: 'Comment updated successfully',
      data: comment,
    };
  }

  async delete(id: string, currentUser?: any) {
    const comment = await this.commentModel.findById(id);

    if (!comment) {
      throw new NotFoundException('Comment not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner = comment.createdBy?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to delete this comment',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const createdById = comment.createdBy?.toString();

        if (!subordinateIds.includes(createdById)) {
          throw new ForbiddenException(
            'You do not have access to delete this comment',
          );
        }
      }
    }

    // Delete all replies (child comments) if this is a parent
    await this.commentModel.deleteMany({ parentId: new Types.ObjectId(id) });

    await this.commentModel.findByIdAndDelete(id);

    return {
      success: true,
      message: 'Comment deleted successfully',
    };
  }

  // Get comments for a specific entity (with threaded structure)
  async findByEntity(entityType: string, entityId: string, currentUser?: any) {
    const result = await this.findAll(
      { entityType, entityId, limit: 100 },
      currentUser,
    );

    // Build threaded structure
    const comments = result.data.comments;
    const commentMap = new Map();
    const rootComments: any[] = [];

    comments.forEach((comment: any) => {
      commentMap.set(comment._id.toString(), {
        ...comment.toObject(),
        replies: [],
      });
    });

    comments.forEach((comment: any) => {
      const commentId = comment._id.toString();
      const parentId =
        comment.parentId?._id?.toString() || comment.parentId?.toString();

      if (parentId && commentMap.has(parentId)) {
        commentMap.get(parentId).replies.push(commentMap.get(commentId));
      } else {
        rootComments.push(commentMap.get(commentId));
      }
    });

    return {
      success: true,
      data: {
        comments: rootComments,
        meta: result.data.meta,
      },
    };
  }

  // Get replies for a specific comment
  async findReplies(parentId: string, currentUser?: any) {
    return this.findAll({ parentId, limit: 50 }, currentUser);
  }
}
