import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  SetMetadata,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'crypto';
import type { Request, Response } from 'express';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../infra/redis/redis.module';
import { AuthUser } from '../decorators/current-user.decorator';

/**
 * 무엇을 기준으로 셀지.
 *  - ip:        요청 IP (TRUST_PROXY=true 면 Caddy 가 넘긴 실제 클라이언트 IP)
 *  - ip+email:  IP + 요청 body 의 email — 한 계정에 대한 비밀번호 대입을 막는다.
 *  - user:      로그인한 계정 id
 *
 * 대학 Wi-Fi 는 강의실 전체가 공인 IP 하나를 쓰므로 IP 단독 한도는 넉넉하게 잡는다.
 */
export type RateLimitScope = 'ip' | 'ip+email' | 'user';

export interface RateLimitRule {
  name: string;
  scope: RateLimitScope;
  limit: number;
  windowSec: number;
}

const RATE_LIMIT_KEY = 'rateLimitRules';

/** 핸들러에 요청 횟수 제한을 건다. 여러 규칙을 주면 모두 통과해야 한다. */
export function RateLimit(...rules: RateLimitRule[]) {
  return applyDecorators(
    SetMetadata(RATE_LIMIT_KEY, rules),
    UseGuards(RateLimitGuard),
  );
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rules = this.reflector.get<RateLimitRule[] | undefined>(
      RATE_LIMIT_KEY,
      context.getHandler(),
    );
    if (!rules?.length) return true;
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();

    for (const rule of rules) {
      const subject = this.subjectOf(rule.scope, req);
      if (!subject) continue;
      const key = `ratelimit:${rule.name}:${digest(subject)}`;
      let count: number;
      let ttl: number;
      try {
        const results = await this.redis
          .multi()
          .set(key, 0, 'EX', rule.windowSec, 'NX')
          .incr(key)
          .ttl(key)
          .exec();
        count = Number(results?.[1]?.[1] ?? 0);
        ttl = Number(results?.[2]?.[1] ?? rule.windowSec);
      } catch (err) {
        // Redis 장애로 로그인 자체가 막히지 않게 제한 없이 통과시킨다.
        this.logger.warn(
          `rate limit check skipped (${rule.name}): ${(err as Error).message}`,
        );
        continue;
      }
      if (count > rule.limit) {
        res.setHeader('Retry-After', String(Math.max(ttl, 1)));
        throw new HttpException(
          'Too many requests. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
    return true;
  }

  private subjectOf(scope: RateLimitScope, req: Request): string | null {
    const ip = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    if (scope === 'ip') return `ip:${ip}`;
    if (scope === 'ip+email') {
      const email = (req.body as { email?: unknown } | undefined)?.email;
      if (typeof email !== 'string') return `ip:${ip}`;
      return `ip:${ip}|email:${email.trim().toLowerCase()}`;
    }
    const user = req.user as AuthUser | undefined;
    return user?.sub ? `user:${user.type}:${user.sub}` : `ip:${ip}`;
  }
}

/** Redis 키에 이메일·IP 원문이 남지 않게 해시한다. */
function digest(value: string): string {
  return createHash('sha256').update(value).digest('base64url').slice(0, 32);
}
