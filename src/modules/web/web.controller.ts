import { Controller, Get, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { join } from 'path';
import { Public } from '../../common/decorators/public.decorator';

@Public()
@ApiExcludeController()
@Controller()
export class WebController {
  @Get(['join', 'professor', 'student'])
  serveApp(@Res() response: Response) {
    return response.sendFile(join(process.cwd(), 'public', 'index.html'));
  }

  /** 로그인·학생 회원가입·소셜 로그인 완료 처리 화면. */
  @Get('login')
  serveLogin(@Res() response: Response) {
    return response.sendFile(join(process.cwd(), 'public', 'login.html'));
  }

  /** 내 계정: 소셜 계정 연동/해제, 비밀번호 변경. */
  @Get('account')
  serveAccount(@Res() response: Response) {
    return response.sendFile(join(process.cwd(), 'public', 'account.html'));
  }
}
