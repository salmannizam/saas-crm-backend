import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { TenantDatabaseLocation } from './schemas/tenant-database-location.schema';

export interface ResolvedTenantDatabase {
  tenantId: string;
  mode: 'shared' | 'dedicated';
  connectionKey: string;
  databaseName?: string;
  status: 'ready' | 'moving' | 'maintenance';
}

/** Central lookup boundary for tenant data placement; callers still use the shared connection today. */
@Injectable()
export class TenantDatabaseResolver {
  constructor(
    @InjectModel(TenantDatabaseLocation.name)
    private readonly locations: Model<TenantDatabaseLocation>,
  ) {}

  async resolve(tenantId: string): Promise<ResolvedTenantDatabase> {
    if (!Types.ObjectId.isValid(tenantId))
      throw new ServiceUnavailableException(
        'Tenant database location is unavailable',
      );
    const location = await this.locations.findOne({ tenantId }).lean().exec();
    // Existing tenants predate the location collection and remain on the shared primary database.
    const resolved: ResolvedTenantDatabase = location
      ? {
          tenantId,
          mode: location.mode,
          connectionKey: location.connectionKey,
          databaseName: location.databaseName,
          status: location.status,
        }
      : { tenantId, mode: 'shared', connectionKey: 'primary', status: 'ready' };
    if (resolved.status !== 'ready')
      throw new ServiceUnavailableException(
        'Tenant data is temporarily unavailable',
      );
    if (resolved.mode !== 'shared' || resolved.connectionKey !== 'primary') {
      throw new ServiceUnavailableException(
        'This tenant database location is not enabled in this deployment',
      );
    }
    return resolved;
  }
}
