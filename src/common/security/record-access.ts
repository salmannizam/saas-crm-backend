import { PERMISSIONS } from '../constants/permissions';

/** Record scope only. Module actions and company/office isolation still apply. */
export function hasCompanyRecordAccess(
  user:
    | {
        permissions?: string[];
      }
    | null
    | undefined,
): boolean {
  return (
    Array.isArray(user?.permissions) &&
    user.permissions.some(
      (permission) =>
        permission === PERMISSIONS.RECORD_ACCESS_ALL || permission === '*',
    )
  );
}
