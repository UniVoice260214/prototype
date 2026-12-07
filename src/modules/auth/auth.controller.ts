import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RateLimit } from '../../common/guards/rate-limit.guard';
import { AuthService } from './auth.service';
import { ChangePasswordDto, MeResponseDto } from './dto/account.dto';
import { LoginDto, TokenResponseDto } from './dto/login.dto';
import { SignupStudentDto } from './dto/signup-student.dto';

/** 한 계정에 대한 비밀번호 대입: IP+이메일당 5분에 10번. */
const LOGIN_PER_ACCOUNT = {
  name: 'login-account',
  scope: 'ip+email',
  limit: 10,
  windowSec: 300,
} as const;
/** 한 IP 에서 여러 계정 대입 (강의실 NAT 를 고려해 넉넉하게). */
const LOGIN_PER_IP = {
  name: 'login-ip',
  scope: 'ip',
  limit: 300,
  windowSec: 300,
} as const;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @RateLimit(LOGIN_PER_ACCOUNT, LOGIN_PER_IP)
  @HttpCode(200)
  @Post('login')
  @ApiOperation({ summary: 'Admin/professor login' })
  @ApiOkResponse({ type: TokenResponseDto })
  login(@Body() dto: LoginDto) {
    return this.auth.loginUser(dto);
  }

  @Public()
  @RateLimit({ name: 'signup-ip', scope: 'ip', limit: 60, windowSec: 600 })
  @Post('student/signup')
  @ApiOperation({ summary: 'Student signup' })
  @ApiOkResponse({ type: TokenResponseDto })
  signupStudent(@Body() dto: SignupStudentDto) {
    return this.auth.signupStudent(dto);
  }

  @Public()
  @RateLimit(LOGIN_PER_ACCOUNT, LOGIN_PER_IP)
  @HttpCode(200)
  @Post('student/login')
  @ApiOperation({ summary: 'Student login' })
  @ApiOkResponse({ type: TokenResponseDto })
  loginStudent(@Body() dto: LoginDto) {
    return this.auth.loginStudent(dto);
  }

  @ApiBearerAuth()
  @Roles('admin', 'professor', 'student')
  @Get('me')
  @ApiOperation({
    summary: '내 계정 정보와 로그인 수단(비밀번호, 연동된 소셜 계정)',
  })
  @ApiOkResponse({ type: MeResponseDto })
  me(@CurrentUser() user: AuthUser) {
    return this.auth.getMe(user);
  }

  @ApiBearerAuth()
  @Roles('admin', 'professor', 'student')
  @RateLimit({ name: 'password', scope: 'user', limit: 10, windowSec: 300 })
  @HttpCode(204)
  @Post('password')
  @ApiOperation({
    summary: '비밀번호 변경 (소셜 전용 계정은 currentPassword 없이 처음 설정)',
  })
  changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.auth.changePassword(user, dto);
  }
}
