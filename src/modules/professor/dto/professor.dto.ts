import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../auth/dto/login.dto';

export class CreateProfessorDto {
  @ApiProperty({ format: 'uuid', description: 'role=professor 인 User의 id' })
  @IsUUID()
  userId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  departmentId: string;
}

export class UpdateProfessorDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  departmentId?: string;
}

/** 관리자가 교수자 로그인 계정(User role=professor)과 교수 프로필을 한 번에 만든다. */
export class CreateProfessorAccountDto {
  @ApiProperty({ example: 'professor@univ.ac.kr' })
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({
    example: 'P@ssw0rd!',
    minLength: PASSWORD_MIN_LENGTH,
    description:
      '초기 비밀번호. 교수자가 로그인 후 계정 설정에서 바꿀 수 있다.',
  })
  @IsString()
  @MinLength(PASSWORD_MIN_LENGTH)
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;

  @ApiProperty({ example: '김교수' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  departmentId: string;
}
