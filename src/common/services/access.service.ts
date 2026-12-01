import { Injectable } from '@nestjs/common';

@Injectable()
export class AccessService {
  hasPermission(
    userPermissions: string[],
    requiredPermissions: string | string[],
  ): boolean {
    if (!requiredPermissions) return true;

    const required = Array.isArray(requiredPermissions)
      ? requiredPermissions
      : [requiredPermissions];

    // Admin wildcard support
    if (userPermissions.includes('*')) {
      return true;
    }

    return required.every((p) => userPermissions.includes(p));
  }
}
