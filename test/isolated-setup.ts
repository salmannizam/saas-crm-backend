import { ConfigModule } from '@nestjs/config';

if (
  process.env.CRM_E2E_ISOLATED !== 'true' ||
  !/^mongodb:\/\/127\.0\.0\.1:\d+\/crm_e2e_[a-f0-9]+\?replicaSet=crm_e2e$/.test(
    process.env.MONGODB_URI || '',
  ) ||
  process.env.REDIS_HOST !== '127.0.0.1'
) {
  throw new Error(
    'Run npm run test:e2e to provision isolated services. Application configuration is not accepted.',
  );
}
// Force the real ConfigModule to use only the runner's disposable configuration.
const forRoot = ConfigModule.forRoot.bind(ConfigModule);
jest
  .spyOn(ConfigModule, 'forRoot')
  .mockImplementation((options) =>
    forRoot({ ...options, ignoreEnvFile: true }),
  );
jest.setTimeout(120_000);
