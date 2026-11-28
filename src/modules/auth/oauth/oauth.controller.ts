import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { CookieOptions, Request, Response } from 'express';
import {
  AuthUser,
  CurrentUser,
} from '../../../common/decorators/current-user.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { RateLimit } from '../../../common/guards/rate-limit.guard';
import {
  OAuthExchangeDto,
  OAuthLinkResponseDto,
  OAuthProviderStatusDto,
} from '../dto/account.dto';
import { TokenResponseDto } from '../dto/login.dto';
import { OAUTH_PROVIDERS } from '../entities/social-account.entity';
import {
  OAUTH_LOGIN_CODE_TTL_MS,
  OAUTH_NONCE_TTL_MS,
  OAuthAudience,
  OAuthFlowError,
  OAuthService,
} from './oauth.service';

const NONCE_COOKIE = 'uv_oauth_nonce';
const COOKIE_PATH = '/auth/oauth';
/** 1회용 로그인 코드를 이 브라우저에 묶는 쿠키. exchange 요청에만 실린다. */
const LOGIN_BINDER_COOKIE = 'uv_oauth_login';
const LOGIN_BINDER_PATH = '/auth/oauth/exchange';

/** 화면 쪽 역할 이름 ↔ 계정 테이블. 교수자 화면은 admin 도 같이 쓴다. */
function audienceFromRole(role: string | undefined): OAuthAudience {
  return role === 'professor' || role === 'admin' || role === 'user'
    ? 'user'
    : 'student';
}

function roleParam(audience: OAuthAudience): 'student' | 'professor' {
  return audience === 'user' ? 'professor' : 'student';
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

@ApiTags('auth')
@Controller('auth/oauth')
export class OAuthController {
  private readonly logger = new Logger(OAuthController.name);

  constructor(
    private readonly oauth: OAuthService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Get('providers')
  @ApiOperation({ summary: '사용 가능한 소셜 로그인 제공자' })
  @ApiOkResponse({ type: [OAuthProviderStatusDto] })
  providers() {
    return this.oauth.providerStatus();
  }

  @Public()
  @RateLimit({ name: 'oauth-start', scope: 'ip', limit: 120, windowSec: 60 })
  @Get(':provider/start')
  @ApiOperation({
    summary: '소셜 로그인 시작 (브라우저 이동용, 제공자 로그인 화면으로 302)',
    description:
      'role=student 는 연결된 계정이 없으면 학생으로 자동 가입한다. role=professor 는 계정 설정에서 미리 연결한 경우에만 로그인된다.',
  })
  @ApiParam({ name: 'provider', enum: OAUTH_PROVIDERS })
  @ApiQuery({ name: 'role', enum: ['student', 'professor'], required: false })
  async start(
    @Param('provider') provider: string,
    @Query('role') role: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const audience = audienceFromRole(role);
    try {
      const { url, nonce } = await this.oauth.createLoginRedirect(
        provider,
        audience,
        this.redirectBase(req),
      );
      this.setNonceCookie(req, res, nonce);
      return res.redirect(302, url);
    } catch (err) {
      return this.redirectError(res, err, { intent: 'login', audience });
    }
  }

  @ApiBearerAuth()
  @Roles('admin', 'professor', 'student')
  @HttpCode(200)
  @Post(':provider/link')
  @ApiOperation({
    summary:
      '로그인한 계정에 소셜 계정 연결 시작 (반환된 url 로 브라우저 이동)',
  })
  @ApiParam({ name: 'provider', enum: OAUTH_PROVIDERS })
  @ApiOkResponse({ type: OAuthLinkResponseDto })
  async link(
    @Param('provider') provider: string,
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OAuthLinkResponseDto> {
    try {
      const { url, nonce } = await this.oauth.createLinkRedirect(
        provider,
        user,
        this.redirectBase(req),
      );
      this.setNonceCookie(req, res, nonce);
      return { url };
    } catch (err) {
      if (err instanceof OAuthFlowError)
        throw new BadRequestException(err.code);
      throw err;
    }
  }

  @Public()
  @Get(':provider/callback')
  @ApiExcludeEndpoint()
  async callback(
    @Param('provider') provider: string,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const cookieNonce = readCookie(req, NONCE_COOKIE);
    res.clearCookie(NONCE_COOKIE, { path: COOKIE_PATH });
    try {
      const result = await this.oauth.handleCallback({
        provider,
        code,
        state,
        error,
        cookieNonce,
        redirectBase: this.redirectBase(req),
      });
      const role = roleParam(result.audience);
      if (result.intent === 'link') {
        return res.redirect(
          302,
          `/account?${new URLSearchParams({ role, linked: result.provider })}`,
        );
      }
      res.cookie(LOGIN_BINDER_COOKIE, result.loginBinder, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.secure,
        path: LOGIN_BINDER_PATH,
        maxAge: OAUTH_LOGIN_CODE_TTL_MS,
      });
      return res.redirect(
        302,
        `/login?${new URLSearchParams({ role, oauth_code: result.loginCode })}`,
      );
    } catch (err) {
      return this.redirectError(res, err);
    }
  }

  @Public()
  @RateLimit({ name: 'oauth-exchange', scope: 'ip', limit: 120, windowSec: 60 })
  @HttpCode(200)
  @Post('exchange')
  @ApiOperation({ summary: '소셜 로그인 1회용 코드를 access token 으로 교환' })
  @ApiOkResponse({ type: TokenResponseDto })
  exchange(
    @Body() dto: OAuthExchangeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const binder = readCookie(req, LOGIN_BINDER_COOKIE);
    res.clearCookie(LOGIN_BINDER_COOKIE, { path: LOGIN_BINDER_PATH });
    return this.oauth.exchangeLoginCode(dto.code, binder);
  }

  @ApiBearerAuth()
  @Roles('admin', 'professor', 'student')
  @HttpCode(204)
  @Delete(':provider')
  @ApiOperation({
    summary:
      '소셜 계정 연결 해제 (비밀번호가 없으면 마지막 로그인 수단은 해제 불가)',
  })
  @ApiParam({ name: 'provider', enum: OAUTH_PROVIDERS })
  unlink(@Param('provider') provider: string, @CurrentUser() user: AuthUser) {
    return this.oauth.unlink(user, provider);
  }

  /**
   * 제공자에 등록할 redirect URI 의 origin. 운영에서는 OAUTH_REDIRECT_BASE_URL 로 고정해
   * Host 헤더에 따라 바뀌지 않게 한다 (env 검증이 production 에서 강제).
   */
  private redirectBase(req: Request): string {
    const configured = this.config.get<string>('OAUTH_REDIRECT_BASE_URL');
    if (configured) return configured.replace(/\/+$/, '');
    return `${req.protocol}://${req.get('host')}`;
  }

  private setNonceCookie(req: Request, res: Response, nonce: string) {
    const options: CookieOptions = {
      httpOnly: true,
      sameSite: 'lax', // 제공자 → 콜백은 top-level GET 이라 Lax 로도 전송된다.
      secure: req.secure,
      path: COOKIE_PATH,
      maxAge: OAUTH_NONCE_TTL_MS,
    };
    res.cookie(NONCE_COOKIE, nonce, options);
  }

  private redirectError(
    res: Response,
    err: unknown,
    fallback?: { intent: 'login' | 'link'; audience: OAuthAudience },
  ) {
    // 브라우저가 직접 이동해 온 요청이라 JSON 에러 대신 화면으로 돌려보낸다.
    if (!(err instanceof OAuthFlowError)) {
      this.logger.error(
        `OAuth flow failed: ${(err as Error)?.stack ?? String(err)}`,
      );
    }
    const code = err instanceof OAuthFlowError ? err.code : 'server_error';
    const context = (err instanceof OAuthFlowError && err.context) || fallback;
    const params = new URLSearchParams({ oauth_error: code });
    if (context) params.set('role', roleParam(context.audience));
    const page = context?.intent === 'link' ? '/account' : '/login';
    return res.redirect(302, `${page}?${params}`);
  }
}
