import {
  Body,
  Controller,
  Get,
  INestApplication,
  Param,
  Post,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import { AllExceptionsFilter } from '../filters/http-exception.filter';
import { QuerySafetyPipe } from './query-safety.pipe';

class RuntimeBody {
  @IsString()
  name: string;
}

// Exercise the real HTTP adapter and production middleware without external services.
@Controller('runtime')
class RuntimeController {
  @Get(':id')
  read(@Param('id') id: string, @Query() query: unknown, @Req() req: any) {
    return { id, query, cookie: req.cookies.access_token, ip: req.ip };
  }

  @Post('json')
  json(@Body() body: RuntimeBody, @Req() req: any) {
    return { body, raw: req.rawBody.toString('utf8') };
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 } }))
  upload(@UploadedFile() file: { size: number }) {
    return { size: file.size };
  }
}

const httpDescribe =
  process.env.CRM_HTTP_TESTS === 'true' ? describe : describe.skip;

httpDescribe('HTTP dependency compatibility', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [RuntimeController],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new QuerySafetyPipe(),
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('preserves routes, cookies and bounded query values', async () => {
    const result = await request(app.getHttpServer())
      .get('/api/v1/runtime/record?limit=1000')
      .set('Cookie', 'access_token=test-cookie')
      .expect(200);
    expect(result.body).toMatchObject({
      id: 'record',
      cookie: 'test-cookie',
      query: { limit: '100' },
    });
  });

  it('rejects repeated query values with the production error response', async () => {
    const result = await request(app.getHttpServer())
      .get('/api/v1/runtime/record?limit=1&limit=2')
      .expect(400);
    expect(result.body).toMatchObject({ success: false, code: 'BAD_REQUEST' });
  });

  it('does not trust spoofed forwarding headers by default', async () => {
    const result = await request(app.getHttpServer())
      .get('/api/v1/runtime/record')
      .set('X-Forwarded-For', '203.0.113.12')
      .expect(200);
    expect(result.body.ip).not.toBe('203.0.113.12');
  });

  it('retains exact raw JSON bytes required for webhook signatures', async () => {
    const raw = '{ "name": "webhook" }';
    const result = await request(app.getHttpServer())
      .post('/api/v1/runtime/json')
      .set('Content-Type', 'application/json')
      .send(raw)
      .expect(201);
    expect(result.body).toEqual({ body: { name: 'webhook' }, raw });
  });

  it('rejects unknown JSON properties', async () => {
    const result = await request(app.getHttpServer())
      .post('/api/v1/runtime/json')
      .send({ name: 'valid', unexpected: true })
      .expect(400);
    expect(result.body.code).toBe('VALIDATION_ERROR');
  });

  it('accepts permitted multipart uploads', async () => {
    const result = await request(app.getHttpServer())
      .post('/api/v1/runtime/upload')
      .attach('file', Buffer.from('safe'), 'example.txt')
      .expect(201);
    expect(result.body.size).toBe(4);
  });

  it('continues to enforce multipart upload size limits', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/runtime/upload')
      .attach('file', Buffer.alloc(9), 'example.txt')
      .expect(413);
  });
});
