import { AccountDocument } from './schemas/account.schema';

/** Products depend on this identity contract, not on product-specific user records. */
export interface IdentityProvider {
  findByEmail(
    email: string,
    includePasswordHash?: boolean,
  ): Promise<AccountDocument | null>;
  findById(accountId: string): Promise<AccountDocument | null>;
  createAccount(data: {
    email: string;
    passwordHash: string;
  }): Promise<AccountDocument>;
}
