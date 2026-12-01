import { Injectable, BadRequestException } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

@Injectable()
export class StorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly publicBucket: string;
  private readonly endpoint: string;

  constructor() {
    const region = process.env.STORAGE_REGION;
    const endpoint = process.env.STORAGE_ENDPOINT;
    const accessKeyId = process.env.STORAGE_ACCESS_KEY;
    const secretAccessKey = process.env.STORAGE_SECRET_KEY;
    const bucket = process.env.STORAGE_BUCKET;
    const publicBucket = process.env.STORAGE_PUBLIC_BUCKET;

    if (!region || !endpoint || !accessKeyId || !secretAccessKey || !bucket) {
      throw new BadRequestException(
        'Storage configuration is incomplete. Check STORAGE_REGION, STORAGE_ENDPOINT, STORAGE_ACCESS_KEY, STORAGE_SECRET_KEY, STORAGE_BUCKET env variables.',
      );
    }
    if (process.env.NODE_ENV === 'production') {
      let storageUrl: URL;
      try {
        storageUrl = new URL(endpoint);
      } catch {
        throw new BadRequestException(
          'STORAGE_ENDPOINT must be a valid HTTPS URL in production',
        );
      }
      if (
        storageUrl.protocol !== 'https:' ||
        storageUrl.username ||
        storageUrl.password
      ) {
        throw new BadRequestException(
          'STORAGE_ENDPOINT must use HTTPS and must not contain embedded credentials in production',
        );
      }
    }

    this.bucket = bucket;
    this.publicBucket = publicBucket || bucket;
    this.endpoint = endpoint;

    this.s3 = new S3Client({
      region,
      endpoint,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true,
    });
  }

  async getPresignedUploadUrl(key: string, mimeType: string, isPublic = false) {
    const bucket = isPublic ? this.publicBucket : this.bucket;

    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: mimeType,
    });

    const url = await getSignedUrl(this.s3, command, { expiresIn: 300 });

    return { key, uploadUrl: url };
  }

  async getPresignedDownloadUrl(key: string, isPublic = false) {
    const bucket = isPublic ? this.publicBucket : this.bucket;

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: 'attachment',
    });

    const url = await getSignedUrl(this.s3, command, { expiresIn: 300 });

    return { url };
  }

  async uploadFile(
    buffer: Buffer,
    key: string,
    mimeType: string,
    isPublic = false,
  ) {
    const bucket = isPublic ? this.publicBucket : this.bucket;

    await this.s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
      }),
    );

    return {
      key,
      url: `${this.endpoint}/${bucket}/${key}`,
    };
  }

  async deleteFile(key: string, isPublic = false) {
    const bucket = isPublic ? this.publicBucket : this.bucket;

    await this.s3.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );
  }

  async check() {
    await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
    return { status: 'ok' };
  }
}
