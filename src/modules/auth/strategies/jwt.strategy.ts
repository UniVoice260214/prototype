import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthUser } from '../../../common/decorators/current-user.decorator';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  /**
   * Return value becomes request.user.
   *
   * Bearer 로는 로그인 토큰(user/student)만 받는다. QR JoinToken(session-join)은
   * QR 이미지·링크로 공유되는 값이라 Bearer 로 통과시키면 역할 검사가 없는
   * 엔드포인트에 누구나 접근할 수 있게 된다. JoinToken 은 요청 body 로만 검증한다.
   */
  async validate(payload: AuthUser): Promise<AuthUser> {
    if (payload?.type !== 'user' && payload?.type !== 'student') {
      throw new UnauthorizedException('Login token required');
    }
    return payload;
  }
}
