import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { SUPPORTED_TARGET_LOCALES } from '../../../common/supported-locales';

export class UploadMaterialDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  courseId: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  sessionId?: string;

  @ApiProperty({ enum: ['lecture', 'major'] })
  @IsEnum(['lecture', 'major'])
  sourceType: 'lecture' | 'major';

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @Transform(({ value }) => (value != null ? parseInt(value, 10) : undefined))
  @IsInt()
  @Min(1)
  week?: number;
}

export class StudentMaterialQueryDto {
  @ApiPropertyOptional({
    description:
      'Join token issued from the QR flow. Optional when a Student JWT is used.',
  })
  @IsOptional()
  @IsString()
  joinToken?: string;
}

export class StudentSlideTranslationQueryDto extends StudentMaterialQueryDto {
  @ApiProperty({ enum: SUPPORTED_TARGET_LOCALES, example: 'en-US' })
  @IsIn(SUPPORTED_TARGET_LOCALES)
  locale: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number;
}

export class TranslatedSlideBlockDto {
  @ApiProperty({ description: 'Left (PDF pt, scale=1 viewport)' })
  x: number;

  @ApiProperty({ description: 'Top (PDF pt, scale=1 viewport)' })
  y: number;

  @ApiProperty()
  w: number;

  @ApiProperty()
  h: number;

  @ApiProperty({ description: 'Original font size (pt)' })
  fontSize: number;

  @ApiProperty({ description: 'Max width the translation may expand to' })
  maxW: number;

  @ApiProperty({ description: 'Max height the translation may expand to' })
  maxH: number;

  @ApiProperty()
  text: string;
}

export class SlideTranslationPageDto {
  @ApiProperty()
  page: number;

  @ApiProperty()
  pageCount: number;

  @ApiProperty()
  width: number;

  @ApiProperty()
  height: number;

  @ApiProperty({
    enum: ['ready', 'failed', 'disabled', 'unavailable'],
    description:
      'ready: translated (blocks may be empty if the page has no Korean text); failed: translation failed, show the original; disabled: server has no translation credentials; unavailable: text could not be read from the PDF',
  })
  status: 'ready' | 'failed' | 'disabled' | 'unavailable';

  @ApiProperty({ type: TranslatedSlideBlockDto, isArray: true })
  blocks: TranslatedSlideBlockDto[];
}

/** 학생 화면에 노출하는 자료 요약. blobUrl 은 프록시 엔드포인트로 대체된다. */
export class StudentMaterialDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  originalFilename: string;

  @ApiProperty({ enum: ['lecture', 'major'] })
  sourceType: 'lecture' | 'major';

  @ApiPropertyOptional({ nullable: true })
  week: number | null;

  @ApiProperty({ enum: ['pending', 'ready', 'failed'] })
  previewStatus: 'pending' | 'ready' | 'failed';

  @ApiProperty()
  createdAt: Date;
}
