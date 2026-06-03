import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';

let app: INestApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  app = moduleRef.createNestApplication();
  await app.init();
});

afterAll(async () => {
  await app.close();
});

describe('Health Check', () => {
  it('GET /health should return status ok', async () => {
    const response = await request(app.getHttpServer()).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.timestamp).toBeDefined();
  });

  it('GET /health should NOT require API key', async () => {
    const response = await request(app.getHttpServer())
      .get('/health');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });
});

describe('API Key Guard', () => {
  it('should return 401 when API key is missing', async () => {
    const response = await request(app.getHttpServer())
      .post('/players/test-id/wallet/deposit')
      .send({ amount: 100, currency: 'SC' });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('UNAUTHORIZED');
    expect(response.body.message).toBe('Invalid or missing API key');
  });

  it('should return 401 when API key is wrong', async () => {
    const response = await request(app.getHttpServer())
      .post('/players/test-id/wallet/deposit')
      .set('X-API-Key', 'wrong-key')
      .send({ amount: 100, currency: 'SC' });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('UNAUTHORIZED');
    expect(response.body.message).toBe('Invalid or missing API key');
  });

  it('should allow requests with valid API key', async () => {
    const response = await request(app.getHttpServer())
      .post('/players/test-id/wallet/deposit')
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', 'test-key')
      .send({ amount: 100, currency: 'SC' });

    // Should get past the guard — 501 means the stub was reached
    expect(response.status).toBe(501);
    expect(response.body.error).toBe('NOT_IMPLEMENTED');
  });
});

describe('Wallet Routes (stubs)', () => {
  it('POST /players/:id/wallet/deposit should return 501', async () => {
    const response = await request(app.getHttpServer())
      .post('/players/test-id/wallet/deposit')
      .set('X-API-Key', 'test-api-key')
      .set('X-Idempotency-Key', 'test-key')
      .send({ amount: 100, currency: 'SC' });

    expect(response.status).toBe(501);
    expect(response.body.error).toBe('NOT_IMPLEMENTED');
  });

  it('GET /players/:id/wallet/transactions should return 501', async () => {
    const response = await request(app.getHttpServer())
      .get('/players/test-id/wallet/transactions')
      .set('X-API-Key', 'test-api-key')
      .query({ currency: 'SC' });

    expect(response.status).toBe(501);
    expect(response.body.error).toBe('NOT_IMPLEMENTED');
  });
});
