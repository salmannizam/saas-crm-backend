import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from 'src/users/schemas/user.schema';

export interface HierarchyQuery {
  userId: string;
  reportingToUserId?: string;
  assignedTo?: string;
  ownerId?: string;
  createdBy?: string;
}

@Injectable()
export class HierarchyService {
  constructor(@InjectModel(User.name) private userModel: Model<UserDocument>) {}

  /**
   * Get all subordinate user IDs (direct + indirect reports)
   */
  async getSubordinateIds(managerId: string): Promise<string[]> {
    const subordinateIds: string[] = [];
    const queue = [managerId];
    const visited = new Set<string>();

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      if (visited.has(currentId)) continue;
      visited.add(currentId);

      const directReports = await this.userModel
        .find({
          reportingToUserId: new Types.ObjectId(currentId),
          isActive: true,
        })
        .select('_id');

      for (const report of directReports) {
        const reportId = report._id.toString();
        if (!visited.has(reportId)) {
          subordinateIds.push(reportId);
          queue.push(reportId);
        }
      }
    }

    return subordinateIds;
  }

  /**
   * Build MongoDB query filter based on user hierarchy
   *
   * @param currentUserId - Logged in user ID
   * @param currentUserRole - Role name (admin, manager, team_lead, employee)
   * @param fieldName - The field to check (assignedTo, ownerId, createdBy)
   */
  async buildHierarchyFilter(
    currentUserId: string,
    currentUserRole: string,
    fieldName: string = 'assignedTo',
  ): Promise<any> {
    // Admin sees everything
    if (currentUserRole === 'admin') {
      return {};
    }

    // Manager sees their own + all subordinates' data
    if (currentUserRole === 'manager') {
      const subordinateIds = await this.getSubordinateIds(currentUserId);
      const allowedIds = [currentUserId, ...subordinateIds];

      return {
        $or: [
          {
            [fieldName]: {
              $in: allowedIds.map((id) => new Types.ObjectId(id)),
            },
          },
          {
            createdBy: { $in: allowedIds.map((id) => new Types.ObjectId(id)) },
          },
        ],
      };
    }

    // Team Lead sees their own + their direct reports' data
    if (currentUserRole === 'team_lead') {
      const directReports = await this.userModel
        .find({
          reportingToUserId: new Types.ObjectId(currentUserId),
          isActive: true,
        })
        .select('_id');

      const allowedIds = [
        currentUserId,
        ...directReports.map((r) => r._id.toString()),
      ];

      return {
        $or: [
          {
            [fieldName]: {
              $in: allowedIds.map((id) => new Types.ObjectId(id)),
            },
          },
          {
            createdBy: { $in: allowedIds.map((id) => new Types.ObjectId(id)) },
          },
        ],
      };
    }

    // Employee sees only their own data
    return {
      $or: [
        { [fieldName]: new Types.ObjectId(currentUserId) },
        { createdBy: new Types.ObjectId(currentUserId) },
      ],
    };
  }
}
