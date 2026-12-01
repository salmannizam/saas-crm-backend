import { hasCompanyRecordAccess } from '../common/security/record-access';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomUUID } from 'crypto';
import { File, FileDocument } from './schemas/file.schema';
import { StorageService } from 'src/storage/storage.service';
import { UsersService } from '../users/users.service';
import { UploadFileDto } from './dto/upload-file.dto';
import {
  getTenantContext,
  runWithTenant,
} from '../common/tenancy/tenant-context';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';

// Allowed file types
const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/csv',
];

// Max file size: 10MB
const MAX_FILE_SIZE = 10 * 1024 * 1024;

@Injectable()
export class FilesService {
  constructor(
    @InjectModel(File.name)
    private fileModel: Model<FileDocument>,
    private storageService: StorageService,
    private usersService: UsersService,
    @InjectConnection() private readonly connection: Connection,
    private readonly subscriptionsService: SubscriptionsService,
  ) {}

  private presentFile(file: any) {
    const presented =
      typeof file.toObject === 'function' ? file.toObject() : { ...file };
    delete presented.storageKey;
    if (!presented.isPublic) delete presented.fileUrl;
    return presented;
  }

  private async findAuthorizedFile(
    id: string,
    currentUser?: any,
    deleteAccess = false,
  ) {
    const file = await this.fileModel
      .findById(id)
      .populate('uploadedBy', 'firstName lastName email')
      .exec();
    if (!file) throw new NotFoundException('File not found');
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const uploadedById =
        file.uploadedBy?._id?.toString() || file.uploadedBy?.toString();
      const isOwner = uploadedById === currentUser.userId;
      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          deleteAccess
            ? 'You do not have access to delete this file'
            : 'You do not have access to this file',
        );
      }
      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        if (!subordinateIds.includes(uploadedById)) {
          throw new ForbiddenException(
            deleteAccess
              ? 'You do not have access to delete this file'
              : 'You do not have access to this file',
          );
        }
      }
    }
    return file;
  }

  private validateFile(file: any) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    if (file.size > MAX_FILE_SIZE) {
      throw new BadRequestException(
        `File size exceeds maximum allowed size of ${MAX_FILE_SIZE / 1024 / 1024}MB`,
      );
    }

    if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
      throw new BadRequestException(
        `File type ${file.mimetype} is not allowed`,
      );
    }
  }

  private generateKey(
    entityType: string,
    entityId: string,
    originalName: string,
  ): string {
    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId)
      throw new BadRequestException(
        'Company context is required for file storage',
      );
    const extension =
      (originalName.split('.').pop() || 'bin')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 12) || 'bin';
    const sanitizedEntityType = entityType
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    const uuid = randomUUID();
    return `${tenantId}/${sanitizedEntityType}/${entityId}/${uuid}.${extension}`;
  }

  async upload(file: any, dto: UploadFileDto, userId: string) {
    this.validateFile(file);

    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId) throw new BadRequestException('Company context is required');
    if (!Types.ObjectId.isValid(dto.entityId))
      throw new BadRequestException('Invalid entity ID');
    const collectionByType: Record<string, string> = {
      LEAD: 'leads',
      CUSTOMER: 'customers',
      DEAL: 'deals',
      TASK: 'tasks',
      CONTACT: 'contacts',
      FOLLOWUP: 'follow_ups',
    };
    const collectionName = collectionByType[dto.entityType.toUpperCase()];
    if (!collectionName)
      throw new BadRequestException('Unsupported file entity type');
    const entity = await this.connection.collection(collectionName).findOne({
      _id: new Types.ObjectId(dto.entityId),
      tenantId: new Types.ObjectId(tenantId),
      ...(getTenantContext()?.allOffices === false
        ? {
            officeId: {
              $in: (getTenantContext()?.officeIds || []).map(
                (id) => new Types.ObjectId(id),
              ),
            },
          }
        : {}),
    });
    if (!entity) throw new NotFoundException('Entity not found');

    const key = this.generateKey(
      dto.entityType,
      dto.entityId,
      file.originalname,
    );

    const uploaded = await this.storageService.uploadFile(
      file.buffer,
      key,
      file.mimetype,
      false,
    );

    let savedFile: any;
    try {
      savedFile = await this.subscriptionsService.withResourceWrite(
        tenantId,
        async () => {
          const storage = await runWithTenant({ tenantId }, () =>
            this.fileModel
              .aggregate([
                { $match: { tenantId: new Types.ObjectId(tenantId) } },
                { $group: { _id: null, total: { $sum: '$fileSize' } } },
              ])
              .exec(),
          );
          const usedBytes = storage[0]?.total || 0;
          await this.subscriptionsService.assertTenantUsageLimit(
            tenantId,
            'CRM',
            'storage_bytes',
            usedBytes + file.size,
            file.size,
          );

          return this.fileModel.create({
            originalName: file.originalname,
            fileName: key.split('/').pop()!,
            mimeType: file.mimetype,
            fileSize: file.size,
            fileUrl: uploaded.url,
            storageKey: uploaded.key,
            uploadedBy: new Types.ObjectId(userId),
            entityId: new Types.ObjectId(dto.entityId),
            officeId: entity.officeId,
            entityType: dto.entityType.toUpperCase(),
            isPublic: false,
          });
        },
      );
    } catch (error) {
      await this.storageService
        .deleteFile(uploaded.key, false)
        .catch(() => undefined);
      throw error;
    }

    return {
      success: true,
      message: 'File uploaded successfully',
      data: this.presentFile(savedFile),
    };
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      entityType,
      entityId,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;
    const page = Math.max(1, Math.floor(Number(query.page) || 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(query.limit) || 20)),
    );

    const filter: any = {};

    // Hierarchy filter
    if (hasCompanyRecordAccess(currentUser)) {
      // Company record access; tenant and office filters still apply
    } else if (currentUser?.canViewHierarchy) {
      const subordinateIds = await this.usersService.getSubordinateIds(
        currentUser.userId,
      );
      const allowedIds = [currentUser.userId, ...subordinateIds];
      filter.uploadedBy = {
        $in: allowedIds.map((id: string) => new Types.ObjectId(id)),
      };
    } else if (currentUser) {
      filter.uploadedBy = new Types.ObjectId(currentUser.userId);
    }

    if (entityType) filter.entityType = entityType.toUpperCase();
    if (entityId) filter.entityId = new Types.ObjectId(entityId);

    if (typeof search === 'string' && search.trim()) {
      const escapedSearch = search
        .trim()
        .slice(0, 100)
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { originalName: { $regex: escapedSearch, $options: 'i' } },
        { fileName: { $regex: escapedSearch, $options: 'i' } },
      ];
    }

    const allowedSortFields = new Set([
      'createdAt',
      'originalName',
      'fileSize',
      'entityType',
    ]);
    const safeSortBy = allowedSortFields.has(sortBy) ? sortBy : 'createdAt';
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      this.fileModel
        .find(filter)
        .populate('uploadedBy', 'firstName lastName email')
        .sort({ [safeSortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(limit)
        .exec(),

      this.fileModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data: data.map((file: any) => this.presentFile(file)),
      meta: {
        total,
        page: Number(page),
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: string, currentUser?: any) {
    const file = await this.findAuthorizedFile(id, currentUser);
    return {
      success: true,
      data: this.presentFile(file),
    };
  }

  async getDownloadUrl(id: string, currentUser?: any) {
    const file = await this.findAuthorizedFile(id, currentUser);

    // If file is public, return direct URL
    if (file.isPublic) {
      return {
        success: true,
        data: { url: file.fileUrl, isPresigned: false },
      };
    }

    // Generate presigned URL for private files
    const presigned = await this.storageService.getPresignedDownloadUrl(
      file.storageKey,
      false,
    );

    return {
      success: true,
      data: { url: presigned.url, isPresigned: true, expiresIn: 300 },
    };
  }

  async delete(id: string, currentUser?: any) {
    const file = await this.findAuthorizedFile(id, currentUser, true);

    // Delete from storage
    await this.storageService.deleteFile(file.storageKey, file.isPublic);

    // Delete from DB
    await this.fileModel.findByIdAndDelete(id);

    return {
      success: true,
      message: 'File deleted successfully',
    };
  }

  // Get files for a specific entity
  async findByEntity(entityType: string, entityId: string, currentUser?: any) {
    return this.findAll({ entityType, entityId, limit: 100 }, currentUser);
  }

  // Get total storage used by user
  async getStorageUsed(userId: string) {
    const result = await this.fileModel.aggregate([
      { $match: { uploadedBy: new Types.ObjectId(userId) } },
      {
        $group: {
          _id: null,
          totalSize: { $sum: '$fileSize' },
          count: { $sum: 1 },
        },
      },
    ]);

    return {
      success: true,
      data: {
        totalSize: result[0]?.totalSize || 0,
        count: result[0]?.count || 0,
      },
    };
  }
}
