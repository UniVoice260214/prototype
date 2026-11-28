import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { SUPPORTED_TARGET_LOCALES } from '../../../common/supported-locales';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './login.dto';

export class SignupStudentDto {
  @ApiProperty({ example: 'student@univ.ac.kr' })
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({ example: 'P@ssw0rd!', minLength: PASSWORD_MIN_LENGTH })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;

  @ApiProperty({ example: 'Nguyen Van A' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ example: 'vi-VN', enum: SUPPORTED_TARGET_LOCALES })
  @IsOptional()
  @IsIn(SUPPORTED_TARGET_LOCALES)
  preferredLocale?: string;
}
