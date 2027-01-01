import { randomUUID } from 'node:crypto';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { testDatabaseUrl } from './database';

describe('HTTP endpoints', () => {
  let app: NestNodeApplication;
  let prisma: PrismaService;
  let resourceId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(new Secrets(3000, testDatabaseUrl(), 15))
      .compile();
    app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    const resource = await prisma.client.orm.public.Resource.create({
      name: 'Court',
    });
    resourceId = resource.id;
  });

  const post = (
    url: string,
    payload: object,
    headers: Record<string, string> = {},
  ) => app.inject({ method: 'POST', url, payload, headers });

  const book = (change: object = {}, key: string = randomUUID()) =>
    post(
      '/bookings',
      {
        resourceId,
        startsAt: '2030-01-01T13:00:00+03:00',
        endsAt: '2030-01-01T11:00:00Z',
        ...change,
      },
      { 'idempotency-key': key },
    );

  describe('POST /resources', () => {
    it('creates a resource', async () => {
      const response = await post('/resources', { name: ' Court 1 ' });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        id: expect.any(String),
        name: 'Court 1',
        createdAt: expect.any(String),
      });
    });

    it('answers 400 for an invalid name', async () => {
      const response = await post('/resources', { name: '' });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        message: [expect.stringMatching(/^name: /)],
      });
    });
  });

  describe('POST /bookings', () => {
    it('answers 201 with the booking and no internal fields', async () => {
      const response = await book();
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        id: expect.any(String),
        resourceId,
        startsAt: '2030-01-01T10:00:00.000Z',
        endsAt: '2030-01-01T11:00:00.000Z',
        status: 'PENDING',
        expiresAt: expect.any(String),
        createdAt: expect.any(String),
      });
    });

    it('answers 200 with the same booking for a repeated request', async () => {
      const key = randomUUID();
      const first = await book({}, key);
      const second = await book({}, key);
      expect([first.statusCode, second.statusCode]).toEqual([201, 200]);
      expect(second.json()).toEqual(first.json());
    });

    it('answers 400 without an idempotency key', async () => {
      const response = await post('/bookings', {
        resourceId,
        startsAt: '2030-01-01T10:00:00Z',
        endsAt: '2030-01-01T11:00:00Z',
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        message: [expect.stringContaining('Idempotency-Key')],
      });
    });

    it.each([
      ['a time without an offset', { startsAt: '2030-01-01T10:00:00' }],
      ['an end before the start', { endsAt: '2030-01-01T09:00:00Z' }],
      ['more than 24 hours', { endsAt: '2030-01-02T10:00:01Z' }],
      [
        'a start in the past',
        { startsAt: '2020-01-01T10:00:00Z', endsAt: '2020-01-01T11:00:00Z' },
      ],
      ['a resource id that is not a UUID', { resourceId: 'court' }],
    ])('answers 400 for %s', async (_name, change) => {
      expect((await book(change)).statusCode).toBe(400);
    });

    it('answers 404 for an unknown resource', async () => {
      expect((await book({ resourceId: randomUUID() })).statusCode).toBe(404);
    });

    it('answers 422 when a key is used for another request', async () => {
      const key = randomUUID();
      await book({}, key);
      const response = await book({ endsAt: '2030-01-01T10:30:00Z' }, key);
      expect(response.statusCode).toBe(422);
    });

    it('gives one 201 and nineteen 409s for the same time', async () => {
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => book()),
      );
      const codes = responses
        .map(({ statusCode }) => statusCode)
        .sort((a, b) => a - b);
      expect(codes).toEqual([201, ...Array<number>(19).fill(409)]);
    });

    it('answers 503 with Retry-After while the resource is busy', async () => {
      await prisma.client.transaction(async (holder) => {
        await holder.orm.public.Resource.where({ id: resourceId })
          .forNoKeyUpdate()
          .first();
        const response = await book();
        expect(response.statusCode).toBe(503);
        expect(response.headers['retry-after']).toBe('3');
      });
    });
  });
});
