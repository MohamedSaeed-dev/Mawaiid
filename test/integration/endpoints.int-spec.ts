import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import {
  badRequestSchema,
  conflictSchema,
  internalErrorSchema,
  notFoundSchema,
  refusedSchema,
  unavailableSchema,
  unprocessableSchema,
} from '../../src/common/dtos/error-envelope.dto';
import { PrismaService } from '../../src/core/database/services/prisma.service';
import { Secrets } from '../../src/core/secrets/secrets';
import { ResourcesService } from '../../src/modules/resources/services/resources.service';
import { testDatabaseUrl } from './database';
import { COURT } from './resources';

describe('HTTP endpoints', () => {
  let app: NestNodeApplication;
  let prisma: PrismaService;
  let resourceId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Secrets)
      .useValue(new Secrets(3000, testDatabaseUrl(), 15, 'mock'))
      .compile();
    app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter(),
    );
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    const resource = await prisma.client.orm.public.Resource.create(COURT);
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
      const response = await post('/resources', {
        ...COURT,
        name: ' Court 1 ',
      });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        success: true,
        statusCode: 201,
        data: {
          id: expect.any(String),
          name: 'Court 1',
          priceMinor: 10000,
          currency: 'SAR',
          createdAt: expect.any(String),
        },
      });
    });

    it('answers 400 for an invalid name', async () => {
      const response = await post('/resources', { ...COURT, name: '' });
      expect(response.statusCode).toBe(400);
      expect(badRequestSchema.parse(response.json()).error.details).toEqual({
        fields: [{ field: 'name', message: expect.any(String) }],
      });
    });
  });

  describe('POST /bookings', () => {
    it('answers 201 with the booking and no internal fields', async () => {
      const response = await book();
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        success: true,
        statusCode: 201,
        data: {
          id: expect.any(String),
          resourceId,
          startsAt: '2030-01-01T10:00:00.000Z',
          endsAt: '2030-01-01T11:00:00.000Z',
          status: 'PENDING',
          expiresAt: expect.any(String),
          createdAt: expect.any(String),
        },
      });
    });

    it('answers 200 with the same booking for a repeated request', async () => {
      const key = randomUUID();
      const first = await book({}, key);
      const second = await book({}, key);
      expect([first.statusCode, second.statusCode]).toEqual([201, 200]);
      expect(second.json()).toEqual({ ...first.json(), statusCode: 200 });
    });

    it('answers 400 without an idempotency key', async () => {
      const response = await post('/bookings', {
        resourceId,
        startsAt: '2030-01-01T10:00:00Z',
        endsAt: '2030-01-01T11:00:00Z',
      });
      expect(response.statusCode).toBe(400);
      expect(badRequestSchema.parse(response.json()).error.details).toEqual({
        fields: [{ field: 'idempotency-key', message: expect.any(String) }],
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
      const response = await book(change);
      expect(response.statusCode).toBe(400);
      const { details } = badRequestSchema.parse(response.json()).error;
      expect(Object.keys(change)).toContain(details.fields[0]!.field);
    });

    it('answers 404 for an unknown resource', async () => {
      const id = randomUUID();
      const response = await book({ resourceId: id });
      expect(response.statusCode).toBe(404);
      expect(notFoundSchema.parse(response.json()).error.details).toEqual({
        type: 'resource',
        id,
      });
    });

    it('answers 422 when a key is used for another request', async () => {
      const key = randomUUID();
      await book({}, key);
      const response = await book({ endsAt: '2030-01-01T10:30:00Z' }, key);
      expect(response.statusCode).toBe(422);
      expect(unprocessableSchema.parse(response.json()).error.details).toEqual({
        idempotencyKey: key,
      });
    });

    it('gives one 201 and nineteen 409s for the same time', async () => {
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => book()),
      );
      const codes = responses
        .map(({ statusCode }) => statusCode)
        .sort((a, b) => a - b);
      expect(codes).toEqual([201, ...Array<number>(19).fill(409)]);
      const refused = responses.find(({ statusCode }) => statusCode === 409)!;
      expect(conflictSchema.parse(refused.json()).error.details).toEqual({
        resourceId,
        startsAt: '2030-01-01T10:00:00.000Z',
        endsAt: '2030-01-01T11:00:00.000Z',
      });
    });

    it('answers 503 with Retry-After while the resource is busy', async () => {
      await prisma.client.transaction(async (holder) => {
        await holder.orm.public.Resource.where({ id: resourceId })
          .forNoKeyUpdate()
          .first();
        const response = await book();
        expect(response.statusCode).toBe(503);
        expect(response.headers['retry-after']).toBe('3');
        expect(unavailableSchema.parse(response.json()).error.details).toEqual({
          retryAfterSeconds: 3,
        });
      });
    });
  });

  describe('errors outside the modules', () => {
    it('answers 404 for an unknown route, without its query', async () => {
      const response = await post('/unknown?token=secret', {});
      expect(response.statusCode).toBe(404);
      expect(notFoundSchema.parse(response.json()).error.details).toEqual({
        type: 'route',
        id: 'POST /unknown',
      });
    });

    it('answers 400 for a body that is not JSON', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/resources',
        payload: '{bad',
        headers: { 'content-type': 'application/json' },
      });
      expect(response.statusCode).toBe(400);
      expect(badRequestSchema.parse(response.json()).error.details).toEqual({
        fields: [],
      });
    });

    it('answers 413 for a body that is too large', async () => {
      const response = await post('/resources', {
        name: 'a'.repeat(200 * 1024),
      });
      expect(response.statusCode).toBe(413);
      expect(refusedSchema.parse(response.json()).statusCode).toBe(413);
    });

    it('logs an unexpected error and answers 500 without details', async () => {
      const log = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
      const failure = new Error('password=hunter2');
      jest
        .spyOn(app.get(ResourcesService), 'create')
        .mockRejectedValue(failure);

      const response = await post('/resources', COURT);

      expect(response.statusCode).toBe(500);
      internalErrorSchema.parse(response.json());
      expect(response.body).not.toContain('hunter2');
      expect(log).toHaveBeenCalledWith(failure);
    });
  });
});
