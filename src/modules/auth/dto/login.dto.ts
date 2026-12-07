import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_MIN_LENGTH = 8;
/** bcrypt 는 72바이트 이후를 무시하므로 그보다 긴 비밀번호는 받지 않는다. */
export const PASSWORD_MAX_LENGTH = 72;

export class LoginDto {
  @ApiProperty({ example: 'professor@univ.ac.kr' })
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({ example: 'P@ssw0rd!', minLength: PASSWORD_MIN_LENGTH })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;
}

export class TokenResponseDto {
  @ApiProperty()
  accessToken: string;

  @ApiProperty({ example: 'Bearer' })
  tokenType: string = 'Bearer';

  @ApiProperty({ example: 'professor' })
  role?: 'admin' | 'professor' | 'student';
}
