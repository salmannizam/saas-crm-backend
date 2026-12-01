import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  SavedFilter,
  SavedFilterDocument,
} from './schemas/saved-filter.schema';
import { CreateSavedFilterDto } from './dto/create-saved-filter.dto';
import { UpdateSavedFilterDto } from './dto/update-saved-filter.dto';

@Injectable()
export class SavedFiltersService {
  constructor(
    @InjectModel(SavedFilter.name)
    private savedFilterModel: Model<SavedFilterDocument>,
  ) {}

  async create(data: CreateSavedFilterDto, userId: string) {
    if (data.isDefault)
      await this.savedFilterModel.updateMany(
        {
          createdBy: new Types.ObjectId(userId),
          module: data.module.toUpperCase(),
        },
        { $set: { isDefault: false } },
      );
    const filter = await this.savedFilterModel.create({
      name: data.name.trim(),
      module: data.module.toUpperCase(),
      filters: data.filters,
      createdBy: new Types.ObjectId(userId),
      isPublic: data.isPublic || false,
      sortOrder: data.sortOrder || 0,
      isDefault: data.isDefault || false,
    });

    return {
      success: true,
      message: 'Saved filter created successfully',
      data: filter,
    };
  }

  async findAll(query: any = {}, currentUser: any) {
    const {
      page = 1,
      limit = 20,
      module,
      search,
      sortBy = 'sortOrder',
      sortOrder = 'asc',
    } = query;

    const filter: any = {
      $or: [
        { createdBy: new Types.ObjectId(currentUser.userId) },
        { isPublic: true },
      ],
    };

    if (module) filter.module = module.toUpperCase();
    if (search) filter.name = { $regex: literalSearch(search), $options: 'i' };

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.savedFilterModel
        .find(filter)
        .populate('createdBy', 'firstName lastName email')
        .sort({ isDefault: -1, [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.savedFilterModel.countDocuments(filter),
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

  async findOne(id: string, currentUser: any) {
    const filter = await this.savedFilterModel
      .findById(id)
      .populate('createdBy', 'firstName lastName email');

    if (!filter) {
      throw new NotFoundException('Saved filter not found');
    }

    // Check access — must be owner or public
    const isOwner = filter.createdBy?._id?.toString() === currentUser.userId;
    if (!isOwner && !filter.isPublic) {
      throw new ForbiddenException(
        'You do not have access to this saved filter',
      );
    }

    return {
      success: true,
      data: filter,
    };
  }

  async update(id: string, data: UpdateSavedFilterDto, currentUser: any) {
    const filter = await this.savedFilterModel.findById(id);

    if (!filter) {
      throw new NotFoundException('Saved filter not found');
    }

    // Only owner can update
    if (
      filter.createdBy.toString() !== currentUser.userId &&
      !currentUser.permissions?.includes('*')
    ) {
      throw new ForbiddenException(
        'You can only update your own saved filters',
      );
    }

    const updateData: any = { updatedAt: new Date() };
    if (data.name) updateData.name = data.name.trim();
    if (data.module) updateData.module = data.module.toUpperCase();
    if (data.filters) updateData.filters = data.filters;
    if (data.isPublic !== undefined) updateData.isPublic = data.isPublic;
    if (data.sortOrder !== undefined) updateData.sortOrder = data.sortOrder;
    if (data.isDefault === true)
      await this.savedFilterModel.updateMany(
        {
          createdBy: filter.createdBy,
          module: filter.module,
          _id: { $ne: filter._id },
        },
        { $set: { isDefault: false } },
      );
    if (data.isDefault !== undefined) updateData.isDefault = data.isDefault;

    const updated = await this.savedFilterModel
      .findByIdAndUpdate(id, updateData, { returnDocument: 'after' })
      .populate('createdBy', 'firstName lastName email');

    return {
      success: true,
      message: 'Saved filter updated successfully',
      data: updated,
    };
  }

  async delete(id: string, currentUser: any) {
    const filter = await this.savedFilterModel.findById(id);

    if (!filter) {
      throw new NotFoundException('Saved filter not found');
    }

    // Only owner or super admin can delete
    if (
      filter.createdBy.toString() !== currentUser.userId &&
      !currentUser.permissions?.includes('*')
    ) {
      throw new ForbiddenException(
        'You can only delete your own saved filters',
      );
    }

    await this.savedFilterModel.findByIdAndDelete(id);

    return {
      success: true,
      message: 'Saved filter deleted successfully',
    };
  }

  // Get filters for a specific module
  async findByModule(module: string, currentUser: any) {
    return this.findAll({ module, limit: 50 }, currentUser);
  }
}
