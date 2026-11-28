import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  OAUTH_PROVIDERS,
  OAuthProviderName,
} from '../entities/social-account.entity';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './login.dto';

export class LinkedAccountDto {
  @ApiProperty({ enum: OAUTH_PROVIDERS })
  provider: OAuthProviderName;

  @ApiPropertyOptional({ example: 'someone@gmail.com', nullable: true })
  email: string | null;

  @ApiProperty()
  linkedAt: Date;
}

export class MeResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['user', 'student'] })
  type: 'user' | 'student';

  @ApiProperty({ enum: ['admin', 'professor', 'student'] })
  role: 'admin' | 'professor' | 'student';

  @ApiProperty()
  email: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true, description: '학생만 해당' })
  preferredLocale?: string | null;

  @ApiProperty({ description: 'false 면 소셜 로그인 전용 계정' })
  hasPassword: boolean;

  @ApiProperty({ type: [LinkedAccountDto] })
  linkedAccounts: LinkedAccountDto[];
}

export class ChangePasswordDto {
  @ApiPropertyOptional({
    description:
      '기존 비밀번호. 소셜 전용 계정이 처음 비밀번호를 정할 때만 생략 가능',
  })
  @IsOptional()
  @IsString()
  @MaxLength(PASSWORD_MAX_LENGTH)
  currentPassword?: string;

  @ApiProperty({
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
  })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  newPassword: string;
}

export class OAuthExchangeDto {
  @ApiProperty({
    description: '소셜 로그인 콜백이 /login 으로 넘겨준 1회용 코드',
  })
  @IsString()
  @Length(20, 128)
  @Matches(/^[A-Za-z0-9_-]+$/)
  code: string;
}

export class OAuthLinkResponseDto {
  @ApiProperty({ description: '브라우저를 이동시킬 제공자 인증 URL' })
  url: string;
}

export class OAuthProviderStatusDto {
  @ApiProperty({ enum: OAUTH_PROVIDERS })
  provider: OAuthProviderName;

  @ApiProperty({ description: 'client id/secret 이 설정돼 사용할 수 있는지' })
  enabled: boolean;
}
