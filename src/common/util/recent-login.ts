import { ForbiddenException } from '@nestjs/common';
import { AuthUser } from '../decorators/current-user.decorator';

/** 로그인 수단을 바꾸는 작업(소셜 연결, 비밀번호 최초 설정)은 이 시간 안에 로그인한 토큰만 허용. */
export const RECENT_LOGIN_WINDOW_SEC = 10 * 60;

/** 프런트가 이 메시지를 보면 다시 로그인시킨 뒤 계정 설정으로 돌려보낸다. */
export const REAUTH_REQUIRED = 'reauth_required';

export function assertRecentLogin(
  auth: AuthUser,
  nowSec = Math.floor(Date.now() / 1000),
): void {
  if (
    typeof auth.iat !== 'number' ||
    nowSec - auth.iat > RECENT_LOGIN_WINDOW_SEC
  ) {
    throw new ForbiddenException(REAUTH_REQUIRED);
  }
}
