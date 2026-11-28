import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { SUPPORTED_TARGET_LOCALES } from '../../../common/supported-locales';

export class StartSessionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  courseId: string;

  @ApiPropertyOptional({ example: 'A반', maxLength: 60 })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  sectionName?: string;

  @ApiProperty({
    example: ['zh-CN', 'vi-VN', 'mn-MN'],
    description: 'List of locales to translate and publish for this session',
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  @IsIn(SUPPORTED_TARGET_LOCALES, { each: true })
  targetLocales: string[];
}

export class IssueStudentTokenDto {
  @ApiPropertyOptional({
    description:
      'Join token issued from the QR flow. Optional when a Student JWT is used.',
  })
  @IsOptional()
  @IsString()
  joinToken?: string;

  @ApiProperty({ example: 'vi-VN' })
  @IsString()
  @IsIn(SUPPORTED_TARGET_LOCALES)
  locale: string;
}

export class LiveKitTokenResponseDto {
  @ApiProperty()
  liveKitUrl: string;

  @ApiProperty()
  token: string;

  @ApiProperty()
  roomName: string;

  @ApiProperty()
  identity: string;
}

export class PublicSessionInfoDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: ['active', 'ended'] })
  status: string;

  @ApiProperty({
    example: ['zh-CN', 'vi-VN', 'mn-MN'],
    description: 'Locales students may choose from for this session',
  })
  targetLocales: string[];

  @ApiProperty()
  courseName: string;

  @ApiProperty({ type: String, nullable: true, example: 'A반' })
  sectionName: string | null;
}
