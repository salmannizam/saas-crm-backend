export interface JwtPayload {
  sub: string; // userId
  roleId: string;
  email: string;
  firstName: string;
  lastName: string;
  isSuperAdmin: boolean;
  reportingToUserId?: string;
  canViewHierarchy: boolean;
  permissions: string[];
  roleName: string;
}
