import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/**
 * JWT payload attached by JwtStrategy.validate().
 */
export interface AuthUser {
  sub: string;
  role?: 'admin' | 'professor' | 'student';
  type: 'user' | 'student' | 'session-join';
  sessionId?: string;
  /** 토큰 발급 시각 (초). 민감한 계정 작업의 '최근 로그인' 확인에 쓴다. */
  iat?: number;
}

export const CurrentUser = createParamDecorator(
  (
    data: keyof AuthUser | undefined,
    ctx: ExecutionContext,
  ): AuthUser | unknown => {
    const request = ctx.switchToHttp().getRequest();
    const user = request.user as AuthUser | undefined;
    if (!user) return undefined;
    return data ? user[data] : user;
  },
);
