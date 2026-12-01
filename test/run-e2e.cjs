// Own both disposable services; never accept an application database/Redis URI.
const { spawn } = require('node:child_process');
const { mkdtempSync, mkdirSync, openSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const net = require('node:net');
const { MongoClient } = require('mongodb');
const Redis = require('ioredis');
const processes = [];
const directory = mkdtempSync(join(tmpdir(), 'crm-e2e-'));
const baseEnv = { PATH: process.env.PATH, HOME: directory, TMPDIR: directory };
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function port() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const value = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return value;
}
function start(binary, args, log) {
  const child = spawn(binary, args, {
    env: baseEnv,
    stdio: log
      ? ['ignore', openSync(join(directory, log), 'a'), 'ignore']
      : 'inherit',
  });
  child.once('error', (error) => {
    child.launchError = error;
  });
  processes.push(child);
  return child;
}
async function retry(operation) {
  for (let i = 0; i < 60; i++) {
    const failed = processes.find(
      (child) => child.launchError || child.exitCode !== null,
    );
    if (failed)
      throw new Error(
        `Disposable service failed: ${failed.launchError?.message || failed.exitCode}`,
      );
    try {
      return await operation();
    } catch {
      await delay(250);
    }
  }
  throw new Error('Disposable service startup timed out');
}
async function cleanup() {
  for (const child of [...processes].reverse()) {
    if (child.exitCode !== null || child.signalCode || child.launchError)
      continue;
    await new Promise((resolve) => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill('SIGTERM');
    });
  }
  rmSync(directory, { recursive: true, force: true });
}
(async () => {
  try {
    const mongoPort = await port();
    let redisPort = await port();
    while (redisPort === mongoPort) redisPort = await port();
    mkdirSync(join(directory, 'mongo'));
    start(
      'mongod',
      [
        '--dbpath',
        join(directory, 'mongo'),
        '--bind_ip',
        '127.0.0.1',
        '--port',
        String(mongoPort),
        '--replSet',
        'crm_e2e',
        '--nounixsocket',
      ],
      'mongo.log',
    );
    start(
      'redis-server',
      [
        '--bind',
        '127.0.0.1',
        '--port',
        String(redisPort),
        '--save',
        '',
        '--appendonly',
        'no',
        '--dir',
        directory,
      ],
      'redis.log',
    );
    const direct = new MongoClient(
      `mongodb://127.0.0.1:${mongoPort}/?directConnection=true`,
      { serverSelectionTimeoutMS: 500 },
    );
    try {
      await retry(() => direct.connect());
      await direct.db('admin').command({
        replSetInitiate: {
          _id: 'crm_e2e',
          members: [{ _id: 0, host: `127.0.0.1:${mongoPort}` }],
        },
      });
      await retry(async () => {
        if (!(await direct.db('admin').command({ hello: 1 })).isWritablePrimary)
          throw new Error('Waiting for primary');
      });
    } finally {
      await direct.close();
    }
    const redis = new Redis({
      host: '127.0.0.1',
      port: redisPort,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    redis.on('error', () => {});
    try {
      await redis.connect();
      await redis.ping();
    } finally {
      redis.disconnect();
    }
    const env = {
      ...baseEnv,
      NODE_ENV: 'test',
      CRM_E2E_ISOLATED: 'true',
      CRM_HTTP_TESTS: 'true',
      CRM_ISOLATION_TEST_URI: `mongodb://127.0.0.1:${mongoPort}/?replicaSet=crm_e2e`,
      MONGODB_URI: `mongodb://127.0.0.1:${mongoPort}/crm_e2e_${randomBytes(8).toString('hex')}?replicaSet=crm_e2e`,
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: String(redisPort),
      JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
      PLATFORM_ADMIN_EMAIL: 'admin@example.test',
      PLATFORM_ADMIN_PASSWORD: randomBytes(24).toString('hex'),
      BILLING_REQUIRE_SUBSCRIPTION: 'true',
      // Multiple test accounts share loopback; keep throttling active with a finite test limit.
      LOGIN_PER_MINUTE: '10',
      API_WRITES_PER_MINUTE: '300',
      BILLING_PROVIDER_CODE: 'unconfigured',
      FRONTEND_URL: 'http://127.0.0.1:3000',
      STORAGE_ENDPOINT: 'http://127.0.0.1:9',
      STORAGE_REGION: 'us-east-1',
      STORAGE_ACCESS_KEY: 'isolated-test',
      STORAGE_SECRET_KEY: 'isolated-test',
      STORAGE_BUCKET: 'isolated-test',
    };
    if (process.argv.includes('--regression')) {
      const regression = spawn(
        process.execPath,
        [
          require.resolve('jest/bin/jest'),
          '--runInBand',
          '--testTimeout=30000',
        ],
        {
          env: {
            ...env,
            LOGIN_PER_MINUTE: '5',
            API_WRITES_PER_MINUTE: '120',
            BILLING_REQUIRE_SUBSCRIPTION: 'false',
          },
          stdio: 'inherit',
        },
      );
      processes.push(regression);
      const deadline = setTimeout(() => regression.kill('SIGKILL'), 180_000);
      const code = await new Promise((resolve, reject) => {
        regression.once('error', reject);
        regression.once('exit', resolve);
      });
      clearTimeout(deadline);
      if (code !== 0) throw new Error('Isolated regression suite failed');
    }
    const jest = spawn(
      process.execPath,
      [
        require.resolve('jest/bin/jest'),
        '--config',
        './test/jest-e2e.json',
        '--runInBand',
      ],
      { env, stdio: 'inherit' },
    );
    processes.push(jest);
    const deadline = setTimeout(() => {
      console.error(
        'Isolated e2e run exceeded three minutes; stopping the test process.',
      );
      jest.kill('SIGKILL');
    }, 180_000);
    jest.once('exit', () => clearTimeout(deadline));
    jest.once('error', () => clearTimeout(deadline));
    process.exitCode = await new Promise((resolve, reject) => {
      jest.once('error', reject);
      jest.once('exit', (code) => resolve(code ?? 1));
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await cleanup();
  }
})();
process.once('SIGINT', () => {
  void cleanup().then(() => process.exit(130));
});
process.once('SIGTERM', () => {
  void cleanup().then(() => process.exit(143));
});
