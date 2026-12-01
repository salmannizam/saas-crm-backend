import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { MembershipsModule } from '../../memberships/memberships.module';
import { UsersModule } from '../../users/users.module';
import { TenantContextInterceptor } from './tenant-context.interceptor';

@Module({
  imports: [MembershipsModule, UsersModule],
  providers: [{ provide: APP_INTERCEPTOR, useClass: TenantContextInterceptor }],
})
export class TenantContextModule {}
