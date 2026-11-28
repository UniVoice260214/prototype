import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RateLimitGuard, RateLimitRule } from './rate-limit.guard';

/** SET NX EX → INCR → TTL 파이프라인을 흉내 내는 메모리 Redis. */
function fakeRedis(options: { fail?: boolean } = {}) {
  const counts = new Map<string, number>();
  return {
    counts,
    multi() {
      const ops: Array<() => [null, unknown]> = [];
      const chain = {
        set(key: string, value: number) {
          ops.push(() => {
            if (!counts.has(key)) counts.set(key, value);
            return [null, 'OK'];
          });
          return chain;
        },
        incr(key: string) {
          ops.push(() => {
            const next = (counts.get(key) ?? 0) + 1;
            counts.set(key, next);
            return [null, next];
          });
          return chain;
        },
        ttl() {
          ops.push(() => [null, 42]);
          return chain;
        },
        exec() {
          if (options.fail) return Promise.reject(new Error('redis down'));
          return Promise.resolve(ops.map((op) => op()));
        },
      };
      return chain;
    },
  };
}

function makeContext(
  rules: RateLimitRule[],
  req: Record<string, unknown>,
  headers: Record<string, string>,
) {
  const handler = () => undefined;
  Reflect.defineMetadata('rateLimitRules', rules, handler);
  return {
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({
        setHeader: (name: string, value: string) => {
          headers[name] = value;
        },
      }),
    }),
  } as any;
}

const LOGIN: RateLimitRule = {
  name: 'login',
  scope: 'ip+email',
  limit: 3,
  windowSec: 300,
};

describe('RateLimitGuard', () => {
  it('blocks the request after the limit with 429 and Retry-After', async () => {
    const redis = fakeRedis();
    const guard = new RateLimitGuard(new Reflector(), redis as any);
    const headers: Record<string, string> = {};
    const req = { ip: '10.0.0.1', body: { email: 'A@univ.ac.kr' } };

    for (let i = 0; i < 3; i++) {
      await expect(
        guard.canActivate(makeContext([LOGIN], req, headers)),
      ).resolves.toBe(true);
    }
    const blocked = guard.canActivate(makeContext([LOGIN], req, headers));
    await expect(blocked).rejects.toBeInstanceOf(HttpException);
    await blocked.catch((err: HttpException) =>
      expect(err.getStatus()).toBe(429),
    );
    expect(headers['Retry-After']).toBe('42');
  });

  it('counts each account separately behind one shared classroom IP', async () => {
    const redis = fakeRedis();
    const guard = new RateLimitGuard(new Reflector(), redis as any);
    for (let student = 0; student < 20; student++) {
      await expect(
        guard.canActivate(
          makeContext(
            [LOGIN],
            { ip: '203.0.113.7', body: { email: `s${student}@univ.ac.kr` } },
            {},
          ),
        ),
      ).resolves.toBe(true);
    }
  });

  it('treats email case variants as the same account and keeps raw values out of keys', async () => {
    const redis = fakeRedis();
    const guard = new RateLimitGuard(new Reflector(), redis as any);
    for (const email of ['a@x.com', 'A@X.com', ' a@x.com ']) {
      await guard.canActivate(
        makeContext([LOGIN], { ip: '10.0.0.1', body: { email } }, {}),
      );
    }
    expect([...redis.counts.values()]).toEqual([3]);
    const [key] = [...redis.counts.keys()];
    expect(key).toMatch(/^ratelimit:login:/);
    expect(key).not.toContain('a@x.com');
    expect(key).not.toContain('10.0.0.1');
  });

  it('lets requests through when Redis is unavailable', async () => {
    const guard = new RateLimitGuard(
      new Reflector(),
      fakeRedis({ fail: true }) as any,
    );
    await expect(
      guard.canActivate(
        makeContext(
          [LOGIN],
          { ip: '10.0.0.1', body: { email: 'a@x.com' } },
          {},
        ),
      ),
    ).resolves.toBe(true);
  });
});
