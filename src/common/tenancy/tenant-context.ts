import { AsyncLocalStorage } from 'async_hooks';

export interface TenantContextData {
  tenantId: string;
  actorId?: string;
  ipAddress?: string;
  userAgent?: string;
  officeIds?: string[];
  allOffices?: boolean;
}

const tenantContext = new AsyncLocalStorage<TenantContextData>();

export function runWithTenant<T>(
  context: TenantContextData,
  callback: () => T,
): T {
  return tenantContext.run(context, callback);
}

export function runWithoutTenant<T>(callback: () => T): T {
  return tenantContext.run(undefined as any, callback);
}

export function getTenantContext() {
  return tenantContext.getStore();
}
