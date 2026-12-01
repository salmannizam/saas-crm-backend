import mongoose from 'mongoose';
import { getConnectionToken } from '@nestjs/mongoose';
import { QuerySafetyPipe } from './common/security/query-safety.pipe';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { installRequestLogger } from './common/observability/request-logger';
import { PlatformAdminSeed } from './platform/platform-admin.seed';
import { RolesService } from './roles/roles.service';
import { runWithTenant } from './common/tenancy/tenant-context';
import { resolveFrontendOrigins } from './config/production-origins';
async function bootstrap() {
  mongoose.set('transactionAsyncLocalStorage', true);
  const app = await NestFactory.create(AppModule, { rawBody: true });
  installRequestLogger(app);
  app.use(helmet());
  app.enableShutdownHooks();

  // Trust only an explicitly configured number of proxy hops so client IP based
  // throttling and audit hashes cannot be spoofed through arbitrary headers.
  const configuredProxyHops = process.env.TRUST_PROXY_HOPS;
  if (
    process.env.NODE_ENV === 'production' &&
    configuredProxyHops === undefined
  ) {
    throw new Error(
      'Set TRUST_PROXY_HOPS explicitly for production (use 0 when the API is directly exposed)',
    );
  }
  const trustedProxyHops =
    configuredProxyHops === undefined ? 0 : Number(configuredProxyHops);
  if (!Number.isSafeInteger(trustedProxyHops) || trustedProxyHops < 0) {
    throw new Error('TRUST_PROXY_HOPS must be a non-negative integer');
  }
  if (trustedProxyHops > 0) {
    app.getHttpAdapter().getInstance().set('trust proxy', trustedProxyHops);
  }

  const configuredFrontendUrl = process.env.FRONTEND_URL?.trim();
  const frontendOrigins = resolveFrontendOrigins(
    configuredFrontendUrl,
    process.env.FRONTEND_ALLOWED_ORIGINS,
    process.env.NODE_ENV === 'production',
  );
  if (process.env.NODE_ENV === 'production') {
    const missingSmtp = [
      'SMTP_HOST',
      'SMTP_USER',
      'SMTP_PASSWORD',
      'SMTP_FROM',
    ].filter((key) => !process.env[key]?.trim());
    if (missingSmtp.length)
      throw new Error(
        `Configure production SMTP delivery; missing: ${missingSmtp.join(', ')}`,
      );
    const smtpPort = Number(process.env.SMTP_PORT || 587);
    if (!Number.isSafeInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535)
      throw new Error('SMTP_PORT must be a valid TCP port');
  }

  // FRONTEND_URL remains the canonical URL used in emails; this list only controls CORS.
  app.enableCors((request: any, done: any) =>
    done(null, {
      // Hosted checkout form POSTs only redirect to a fixed page and never mutate billing.
      ...(/^\/api\/v1\/billing\/return\/cashfree\/[a-f0-9]{24}$/i.test(
        request.path || '',
      )
        ? { origin: false }
        : {
            origin: (origin, callback) => {
              if (!origin || frontendOrigins.includes(origin))
                return callback(null, true);
              return callback(new Error('Origin is not allowed by CORS'));
            },
          }),
      credentials: true,
      methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
      allowedHeaders:
        'Content-Type, Accept, Authorization, X-Tenant-Id, X-Platform-Emulation-Mode, X-Platform-Emulation-Token, X-Integration-Secret',
    }),
  );

  // Cookie parser
  app.use(cookieParser());

  // Global prefix
  app.setGlobalPrefix('api/v1');

  // Validation
  app.useGlobalPipes(
    new QuerySafetyPipe(),
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  // Global exception filter
  app.useGlobalFilters(new AllExceptionsFilter());

  const port = process.env.PORT || 3001;
  const connection = app.get<mongoose.Connection>(getConnectionToken());
  const topology = await connection.db.admin().command({ hello: 1 });
  if (!topology.setName && topology.msg !== 'isdbgrid') {
    throw new Error(
      'MongoDB must run as a replica set or sharded cluster; company provisioning and quota writes require transactions',
    );
  }
  await app.init();
  // Do not accept writes until unique tenant and billing indexes are ready.
  await Promise.all(
    Object.values(connection.models).map((model) => model.init()),
  );
  await app.get(PlatformAdminSeed, { strict: false }).ensureInitialAdmin();
  const tenantModel = connection.model('Tenant');
  const tenantIds = await tenantModel.distinct('_id');
  const rolesService = app.get(RolesService, { strict: false });
  for (const tenantId of tenantIds) {
    const id = tenantId.toString();
    await runWithTenant({ tenantId: id }, () =>
      rolesService.initializeTenantRoles(id),
    );
  }
  await app.listen(port);
  console.log(`🚀 Server running on http://localhost:${port}/api/v1`);
}
bootstrap().catch((error) => {
  console.error('Application startup failed:', error.message);
  process.exit(1);
});
