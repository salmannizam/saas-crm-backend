import { ConfigService } from '@nestjs/config';

export function getJwtAccessSecret(configService: ConfigService): string {
  const secret = configService.getOrThrow<string>('JWT_ACCESS_SECRET');
  if (Buffer.byteLength(secret, 'utf8') < 32) {
    throw new Error(
      'JWT_ACCESS_SECRET must be at least 32 bytes; generate a unique random value for this environment',
    );
  }
  return secret;
}
