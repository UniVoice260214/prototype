jest.mock('bcrypt', () => ({
  compare: jest.fn(),
  hash: jest.fn(),
}));

import { SessionService } from './session.service';
import { RedisKeys } from '../../common/redis-keys';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { BadRequestException, ForbiddenException } from '@nestjs/common';

const ADMIN_USER: AuthUser = {
  sub: 'admin-1',
  role: 'admin',
  type: 'user',
};

function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    id: 'session-123',
    courseId: 'course-1',
    sectionName: null,
    liveKitRoomName: 'room-1',
    status: 'active',
    targetLocales: ['vi-VN'],
    startedAt: new Date('2026-01-01T00:00:00.000Z'),
    endedAt: null,
    ...overrides,
  } as any;
}

function makeService(options: {
  session?: any;
  workerStatus?: string | null;
  order?: string[];
  timeoutSec?: number;
  redisGetError?: Error;
  deleteRoomError?: Error;
  sessionAccessError?: Error;
  visibleSessions?: any[];
}) {
  const order = options.order ?? [];
  const session = options.session ?? makeSession();
  let nextSessionId = 1;
  const sessions = {
    findOne: jest.fn(async () => session),
    save: jest.fn(async (entity) => {
      order.push('db.save');
      return entity.id ? entity : { ...entity, id: `new-${nextSessionId++}` };
    }),
    create: jest.fn((entity) => entity),
    delete: jest.fn(async () => undefined),
  };
  const pipeline = { set: jest.fn(), exec: jest.fn() };
  const redis = {
    set: jest.fn(async (...args: unknown[]) => {
      order.push(`redis.set:${args[1]}`);
    }),
    get: jest.fn(async (key: string) => {
      if (options.redisGetError) throw options.redisGetError;
      if (key === RedisKeys.workerStatus(session.id)) {
        return options.workerStatus ?? null;
      }
      return null;
    }),
    del: jest.fn(async (..._keys: string[]) => {
      order.push('redis.del');
    }),
    multi: jest.fn(() => pipeline),
  };
  const liveKit = {
    createRoom: jest.fn(),
    createAccessToken: jest.fn(async () => 'professor-livekit-token'),
    deleteRoom: jest.fn(async () => {
      order.push('livekit.deleteRoom');
      if (options.deleteRoomError) throw options.deleteRoomError;
    }),
  };
  const events = {
    publishSessionStarted: jest.fn(),
    publishSessionEnded: jest.fn(async () => {
      order.push('events.ended');
    }),
  };
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'WORKER_STOP_TIMEOUT_SEC') return options.timeoutSec ?? 0;
      if (key === 'WORKER_STOP_POLL_INTERVAL_MS') return 1;
      if (key === 'LIVEKIT_URL') return 'ws://livekit';
      return undefined;
    }),
  };
  const courseAccess = {
    findCourseForUser: jest.fn(async () => ({
      id: 'course-1',
      professorId: 'professor-1',
      major: 'ai',
    })),
    findSessionForUser: jest.fn(async () => {
      if (options.sessionAccessError) throw options.sessionAccessError;
      return session;
    }),
    findSessionsForUser: jest.fn(
      async () => options.visibleSessions ?? [session],
    ),
  };

  const courses = {
    findOne: jest.fn(async () => ({
      id: session.courseId,
      name: 'Test Course',
    })),
  };
  const attendances = { upsert: jest.fn(async () => undefined) };

  const service = new SessionService(
    sessions as any,
    attendances as any,
    { find: jest.fn(async () => []) } as any,
    courses as any,
    redis as any,
    liveKit as any,
    events as any,
    {} as any,
    config as any,
    courseAccess as any,
  );

  return {
    service,
    attendances,
    session,
    sessions,
    courses,
    redis,
    pipeline,
    liveKit,
    events,
    config,
    courseAccess,
    order,
  };
}

describe('SessionService recovery', () => {
  it('reissues the professor token for an active session', async () => {
    const { service, liveKit } = makeService({});

    await expect(
      service.issueProfessorToken('session-123', ADMIN_USER),
    ).resolves.toEqual({
      liveKitUrl: 'ws://livekit',
      token: 'professor-livekit-token',
      roomName: 'room-1',
      identity: 'professor-professor-1',
    });
    expect(liveKit.createAccessToken).toHaveBeenCalledWith({
      identity: 'professor-professor-1',
      roomName: 'room-1',
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      name: 'Professor',
      metadata: { role: 'professor', sessionId: 'session-123' },
    });
  });

  it('rejects professor token reissue for an ended session', async () => {
    const { service, liveKit } = makeService({
      session: makeSession({ status: 'ended' }),
    });

    await expect(
      service.issueProfessorToken('session-123', ADMIN_USER),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(liveKit.createAccessToken).not.toHaveBeenCalled();
  });

  it("rejects access to another professor's session", async () => {
    const { service, liveKit } = makeService({
      sessionAccessError: new ForbiddenException(
        'Course is not owned by this professor',
      ),
    });

    await expect(
      service.issueProfessorToken('session-123', ADMIN_USER),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(liveKit.createAccessToken).not.toHaveBeenCalled();
  });

  it('lists only active sessions through the access service', async () => {
    const { service, courseAccess } = makeService({ visibleSessions: [] });

    await expect(service.findActive('course-1', ADMIN_USER)).resolves.toEqual(
      [],
    );
    expect(courseAccess.findSessionsForUser).toHaveBeenCalledWith(
      { courseId: 'course-1', status: 'active' },
      ADMIN_USER,
    );
  });
});

describe('SessionService.start', () => {
  const professor: AuthUser = {
    type: 'user',
    role: 'professor',
    sub: 'user-1',
  };
  const dto = { courseId: 'course-1', targetLocales: ['vi-VN'] };

  it('starts simultaneous sections with separate rooms and worker configs under the same major', async () => {
    const { service, liveKit, events, pipeline } = makeService({});
    const [a, b] = await Promise.all([
      service.start({ ...dto, sectionName: ' A반 ' }, professor),
      service.start(
        { ...dto, sectionName: 'B반', targetLocales: ['zh-CN'] },
        professor,
      ),
    ]);
    expect(a.session.sectionName).toBe('A반');
    expect(b.session.sectionName).toBe('B반');
    expect(a.session.id).not.toBe(b.session.id);
    expect(a.liveKit.roomName).not.toBe(b.liveKit.roomName);
    for (const { session, liveKit: grant } of [a, b]) {
      const event = {
        sessionId: session.id,
        courseId: dto.courseId,
        major: 'ai',
        liveKitRoomName: session.liveKitRoomName,
        targetLocales: session.targetLocales,
      };
      expect(grant.roomName).toBe(session.liveKitRoomName);
      expect(liveKit.createRoom).toHaveBeenCalledWith(grant.roomName);
      expect(events.publishSessionStarted).toHaveBeenCalledWith(event);
      const config = pipeline.set.mock.calls.find(
        ([key]) => key === RedisKeys.sessionConfig(session.id),
      );
      expect(JSON.parse(config![1])).toMatchObject(event);
    }
  });

  it('continues to accept a session without a section name', async () => {
    const { service } = makeService({});
    const { session } = await service.start(dto, professor);
    expect(session.sectionName).toBeNull();
  });

  it('cleans up only the failed room when issuing its professor token fails', async () => {
    const { service, sessions, liveKit, redis, events } = makeService({});
    const a = await service.start({ ...dto, sectionName: 'A반' }, professor);
    liveKit.createAccessToken.mockRejectedValueOnce(
      new Error('cannot issue token'),
    );
    await expect(
      service.start({ ...dto, sectionName: 'B반' }, professor),
    ).rejects.toThrow('cannot issue token');
    expect(events.publishSessionStarted).toHaveBeenCalledTimes(1);
    expect(sessions.delete).toHaveBeenCalledWith('new-2');
    expect(liveKit.deleteRoom).toHaveBeenCalledTimes(1);
    expect(liveKit.deleteRoom).not.toHaveBeenCalledWith(a.liveKit.roomName);
    expect(redis.del).toHaveBeenCalledWith(
      RedisKeys.sessionConfig('new-2'),
      RedisKeys.sessionStatus('new-2'),
    );
  });
});

describe('SessionService.getStatus', () => {
  it('returns worker status after checking session access', async () => {
    const worker = { status: 'ready', ts: 123 };
    const { service, courseAccess } = makeService({
      workerStatus: JSON.stringify(worker),
    });

    await expect(service.getStatus('session-123', ADMIN_USER)).resolves.toEqual(
      {
        session: expect.objectContaining({
          id: 'session-123',
          status: 'active',
        }),
        worker,
      },
    );
    expect(courseAccess.findSessionForUser).toHaveBeenCalledWith(
      'session-123',
      ADMIN_USER,
    );
  });

  it('rejects worker status access for a session the user cannot manage', async () => {
    const { service, redis } = makeService({
      sessionAccessError: new ForbiddenException(
        'Course is not owned by this professor',
      ),
    });

    await expect(
      service.getStatus('session-123', ADMIN_USER),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(redis.get).not.toHaveBeenCalled();
  });
});

describe('SessionService.end', () => {
  it('publishes sessions.ended before deleting the LiveKit room', async () => {
    const { service, order } = makeService({
      workerStatus: JSON.stringify({ status: 'stopped', ts: 1 }),
    });

    await service.end('session-123', ADMIN_USER);

    expect(order.indexOf('events.ended')).toBeLessThan(
      order.indexOf('livekit.deleteRoom'),
    );
  });

  it('deletes the room immediately when worker status is stopped', async () => {
    const { service, liveKit, redis } = makeService({
      workerStatus: JSON.stringify({ status: 'stopped', ts: 1 }),
      timeoutSec: 8,
    });

    await service.end('session-123', ADMIN_USER);

    expect(redis.get).toHaveBeenCalledTimes(1);
    expect(liveKit.deleteRoom).toHaveBeenCalledWith('room-1');
  });

  it('continues ending the session when worker stopped polling times out', async () => {
    const { service, liveKit, sessions, redis } = makeService({
      workerStatus: null,
      timeoutSec: 0,
    });

    await service.end('session-123', ADMIN_USER);

    expect(liveKit.deleteRoom).toHaveBeenCalledWith('room-1');
    expect(sessions.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'ended' }),
    );
    expect(redis.del).toHaveBeenCalled();
  });

  it('marks Redis status as ending before publishing sessions.ended', async () => {
    const { service, order, redis } = makeService({
      workerStatus: JSON.stringify({ status: 'stopped', ts: 1 }),
    });

    await service.end('session-123', ADMIN_USER);

    expect(redis.set).toHaveBeenCalledWith(
      RedisKeys.sessionStatus('session-123'),
      'ending',
      'EX',
      expect.any(Number),
    );
    expect(order.indexOf('redis.set:ending')).toBeLessThan(
      order.indexOf('events.ended'),
    );
  });

  it('stores endedAt when DB session is ended', async () => {
    const { service, session, sessions } = makeService({
      workerStatus: JSON.stringify({ status: 'stopped', ts: 1 }),
    });

    await service.end('session-123', ADMIN_USER);

    expect(session.status).toBe('ended');
    expect(session.endedAt).toBeInstanceOf(Date);
    expect(sessions.save).toHaveBeenCalledWith(session);
  });

  it('cleans Redis only after room deletion and DB ended save', async () => {
    const { service, order } = makeService({
      workerStatus: JSON.stringify({ status: 'stopped', ts: 1 }),
    });

    await service.end('session-123', ADMIN_USER);

    expect(order).toEqual([
      'redis.set:ending',
      'events.ended',
      'livekit.deleteRoom',
      'db.save',
      'redis.del',
    ]);
  });

  it('removes session config, session status, and worker status keys at the end', async () => {
    const { service, redis } = makeService({
      workerStatus: JSON.stringify({ status: 'stopped', ts: 1 }),
    });

    await service.end('session-123', ADMIN_USER);

    expect(redis.del).toHaveBeenCalledWith(
      RedisKeys.sessionConfig('session-123'),
      RedisKeys.sessionStatus('session-123'),
      RedisKeys.workerStatus('session-123'),
    );
  });

  it('is safe to call repeatedly after the DB session is ended', async () => {
    const session = makeSession();
    const { service, liveKit, events } = makeService({
      session,
      workerStatus: JSON.stringify({ status: 'stopped', ts: 1 }),
    });

    await service.end('session-123', ADMIN_USER);
    await service.end('session-123', ADMIN_USER);

    expect(events.publishSessionEnded).toHaveBeenCalledTimes(1);
    expect(liveKit.deleteRoom).toHaveBeenCalledTimes(1);
  });

  it('continues when room is already deleted or deleteRoom fails', async () => {
    const { service, sessions, redis } = makeService({
      workerStatus: JSON.stringify({ status: 'stopped', ts: 1 }),
      deleteRoomError: new Error('already gone'),
    });

    await service.end('session-123', ADMIN_USER);

    expect(sessions.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'ended' }),
    );
    expect(redis.del).toHaveBeenCalled();
  });

  it('falls back safely when Redis worker-status polling fails', async () => {
    const { service, liveKit, sessions, redis } = makeService({
      redisGetError: new Error('redis unavailable'),
      timeoutSec: 0,
    });

    await service.end('session-123', ADMIN_USER);

    expect(redis.get).toHaveBeenCalledWith(
      RedisKeys.workerStatus('session-123'),
    );
    expect(liveKit.deleteRoom).toHaveBeenCalledWith('room-1');
    expect(sessions.save).toHaveBeenCalled();
  });
});
