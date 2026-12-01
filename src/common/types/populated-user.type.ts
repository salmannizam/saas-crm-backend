import { Role } from '../../roles/schemas/role.schema';

export type PopulatedUser = {
  _id: string;
  email: string;
  roleId: Role;
};
