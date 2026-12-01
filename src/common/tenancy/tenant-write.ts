import { AsyncLocalStorage } from 'async_hooks';
import { Model } from 'mongoose';
import { NotFoundException } from '@nestjs/common';
import { Tenant } from '../../tenants/schemas/tenant.schema';

const committedWork = new AsyncLocalStorage<Array<() => Promise<unknown>>>();

// Serialize quota-changing writes for a company with a MongoDB transaction.
// A conflicting tenant-row write retries the entire count + resource write.
export async function tenantWrite<T>(
  tenants: Model<Tenant>,
  tenantId: string,
  work: () => Promise<T>,
  allowInactive = false,
): Promise<T> {
  let callbacks: Array<() => Promise<unknown>> = [];
  const result = await tenants.db.transaction(async () => {
    callbacks = [];
    return committedWork.run(callbacks, async () => {
      const locked = await tenants.updateOne(
        { _id: tenantId, ...(!allowInactive && { status: 'active' }) },
        { $inc: { resourceRevision: 1 } },
      );
      if (!locked.matchedCount)
        throw new NotFoundException('Active company not found');
      return work();
    });
  });
  for (const callback of callbacks) await callback();
  return result;
}

export async function afterTenantCommit(work: () => Promise<unknown>) {
  const callbacks = committedWork.getStore();
  if (callbacks) {
    callbacks.push(work);
    return;
  }
  await work();
}
