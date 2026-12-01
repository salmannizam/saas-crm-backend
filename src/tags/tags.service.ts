import { literalSearch } from '../common/security/query-safety.pipe';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tag, TagDocument } from './schemas/tag.schema';
import { CreateTagDto } from './dto/create-tag.dto';
import { UpdateTagDto } from './dto/update-tag.dto';

@Injectable()
export class TagsService {
  constructor(
    @InjectModel(Tag.name)
    private tagModel: Model<TagDocument>,
  ) {}

  async create(data: CreateTagDto, currentUser: any) {
    // Check if tag with same name already exists (case-insensitive)
    const existing = await this.tagModel.findOne({
      name: { $regex: `^${data.name}$`, $options: 'i' },
    });

    if (existing) {
      throw new BadRequestException(`Tag "${data.name}" already exists`);
    }

    const tag = await this.tagModel.create({
      name: data.name.trim(),
      color: data.color || '#6B7280',
      modules: data.modules || [],
      isActive: data.isActive !== false,
      createdBy: currentUser._id,
    });

    return {
      success: true,
      message: 'Tag created successfully',
      data: tag,
    };
  }

  async findAll(query: any = {}) {
    const {
      page = 1,
      limit = 50,
      module,
      search,
      isActive,
      sortBy = 'name',
      sortOrder = 'asc',
    } = query;

    const filter: any = {};

    if (module) filter.modules = module;
    if (isActive !== undefined)
      filter.isActive = isActive === 'true' || isActive === true;
    if (search) filter.name = { $regex: literalSearch(search), $options: 'i' };

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.tagModel
        .find(filter)
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.tagModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data: {
        items: data,
        meta: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
    };
  }

  async findOne(id: string) {
    const tag = await this.tagModel.findById(id);

    if (!tag) {
      throw new NotFoundException('Tag not found');
    }

    return {
      success: true,
      data: tag,
    };
  }

  async update(id: string, data: UpdateTagDto, currentUser: any) {
    // Check for name conflict if updating name
    if (data.name) {
      const existing = await this.tagModel.findOne({
        _id: { $ne: id },
        name: { $regex: `^${data.name}$`, $options: 'i' },
      });

      if (existing) {
        throw new BadRequestException(`Tag "${data.name}" already exists`);
      }
    }

    const updateData: any = { updatedAt: new Date() };
    if (data.name) updateData.name = data.name.trim();
    if (data.color) updateData.color = data.color;
    if (data.modules) updateData.modules = data.modules;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    updateData.updatedBy = currentUser._id;

    const tag = await this.tagModel.findByIdAndUpdate(id, updateData, {
      returnDocument: 'after',
    });

    if (!tag) {
      throw new NotFoundException('Tag not found');
    }

    return {
      success: true,
      message: 'Tag updated successfully',
      data: tag,
    };
  }

  // Soft delete (super admin only)
  async delete(id: string, currentUser: any) {
    const tag = await this.tagModel.findById(id);

    if (!tag) {
      throw new NotFoundException('Tag not found');
    }

    // Soft delete — just deactivate
    await this.tagModel.findByIdAndUpdate(id, {
      isActive: false,
      updatedAt: new Date(),
      updatedBy: currentUser._id,
    });

    return {
      success: true,
      message: 'Tag deleted successfully',
    };
  }

  // Hard delete (super admin only)
  async hardDelete(id: string, currentUser: any) {
    const tag = await this.tagModel.findByIdAndDelete(id, {
      updatedBy: currentUser._id,
    });

    if (!tag) {
      throw new NotFoundException('Tag not found');
    }

    return {
      success: true,
      message: 'Tag permanently deleted',
    };
  }

  // Get tags by module
  async findByModule(module: string) {
    return this.findAll({ module, limit: 100 });
  }
}
