import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CourseAccessModule } from '../../common/access/course-access.module';
import { Glossary } from '../glossary/entities/glossary.entity';
import { Session } from '../session/entities/session.entity';
import { MaterialPage } from './entities/material-page.entity';
import { MaterialTranslation } from './entities/material-translation.entity';
import { Material } from './entities/material.entity';
import { MaterialController } from './material.controller';
import { MaterialIndexingSubscriber } from './material-indexing.subscriber';
import { MaterialPreviewService } from './material-preview.service';
import { MaterialService } from './material.service';
import { StudentMaterialController } from './student-material.controller';
import {
  MaterialTranslationService,
  SLIDE_TEXT_EXTRACTOR,
} from './translation/material-translation.service';
import { extractSlidePages } from './translation/slide-text-extractor';
import { SlideTranslator } from './translation/slide-translator';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Material,
      MaterialPage,
      MaterialTranslation,
      Glossary,
      Session,
    ]),
    CourseAccessModule,
  ],
  controllers: [MaterialController, StudentMaterialController],
  providers: [
    MaterialService,
    MaterialPreviewService,
    MaterialIndexingSubscriber,
    MaterialTranslationService,
    SlideTranslator,
    { provide: SLIDE_TEXT_EXTRACTOR, useValue: extractSlidePages },
  ],
  exports: [MaterialService],
})
export class MaterialModule {}
