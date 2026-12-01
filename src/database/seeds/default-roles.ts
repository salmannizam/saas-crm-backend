import { PERMISSIONS } from '../../common/constants/permissions';

export const DEFAULT_ROLES = [
  {
    name: 'Admin',
    code: 'ADMIN',
    level: 1,
    isSystemRole: true,
    permissions: Object.values(PERMISSIONS),
  },
];
