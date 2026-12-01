import { SetMetadata } from '@nestjs/common';

export const SKIP_TENANT_CONTEXT = 'skipTenantContext';
export const SkipTenantContext = () => SetMetadata(SKIP_TENANT_CONTEXT, true);
