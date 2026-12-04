import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { IsNull, Repository } from 'typeorm';
import { BlobService } from '../../../infra/blob/blob.service';
import { REDIS_SUBSCRIBER } from '../../../infra/redis/redis.module';
import {
  EVENT_CHANNELS,
  SessionsStartedEvent,
} from '../../events/events.types';
import { Glossary } from '../../glossary/entities/glossary.entity';
import { Session } from '../../session/entities/session.entity';
import { MaterialPage } from '../entities/material-page.entity';
import { MaterialTranslation } from '../entities/material-translation.entity';
import { Material } from '../entities/material.entity';
import type { ExtractedPage } from './slide-text-extractor';
import { PriorityLimiter } from './priority-limiter';
import { GlossaryHint, SlideTranslator } from './slide-translator';

export type SlideTranslationStatus =
  | 'ready'
  | 'failed'
  | 'disabled'
  | 'unavailable';

export interface TranslatedSlideBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  maxW: number;
  maxH: number;
  text: string;
}

export interface SlideTranslationPage {
  page: number;
  pageCount: number;
  width: number;
  height: number;
  status: SlideTranslationStatus;
  blocks: TranslatedSlideBlock[];
}

/** 테스트에서 PDF 추출을 바꿔 끼우기 위한 토큰. */
export const SLIDE_TEXT_EXTRACTOR = Symbol('SLIDE_TEXT_EXTRACTOR');
export type SlideTextExtractor = (pdf: Buffer) => Promise<ExtractedPage[]>;

/**
 * 강의자료 번역.
 *  1. 미리보기 PDF 에서 페이지별 글자 블록과 위치를 한 번 추출한다 (material_pages).
 *  2. 페이지 × 언어 단위로 OpenAI 번역 후 저장한다 (material_translations).
 *  3. 수업이 시작되거나 수업 중 자료가 준비되면 그 수업 언어 전부를 미리 번역하고,
 *     학생이 아직 번역되지 않은 페이지를 열면 그 페이지를 먼저 번역한다.
 * 같은 작업이 겹치면 진행 중인 Promise 를 공유한다.
 */
@Injectable()
export class MaterialTranslationService implements OnModuleInit {
  private readonly logger = new Logger(MaterialTranslationService.name);
  private readonly limiter: PriorityLimiter;
  private readonly extracting = new Map<string, Promise<MaterialPage[]>>();
  private readonly translating = new Map<
    string,
    Promise<MaterialTranslation>
  >();
  private readonly prewarming = new Set<string>();

  constructor(
    @InjectRepository(Material)
    private readonly materials: Repository<Material>,
    @InjectRepository(MaterialPage)
    private readonly pages: Repository<MaterialPage>,
    @InjectRepository(MaterialTranslation)
    private readonly translations: Repository<MaterialTranslation>,
    @InjectRepository(Glossary)
    private readonly glossaries: Repository<Glossary>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
    @Inject(SLIDE_TEXT_EXTRACTOR) private readonly extract: SlideTextExtractor,
    private readonly blob: BlobService,
    private readonly translator: SlideTranslator,
    config: ConfigService,
  ) {
    this.limiter = new PriorityLimiter(
      Number(config.get<string>('MATERIAL_TRANSLATE_CONCURRENCY') ?? '2'),
    );
  }

  async onModuleInit(): Promise<void> {
    await this.subscriber.subscribe(EVENT_CHANNELS.SESSIONS_STARTED);
    this.subscriber.on('message', (channel, raw) => {
      if (channel !== EVENT_CHANNELS.SESSIONS_STARTED) return;
      let event: SessionsStartedEvent;
      try {
        event = JSON.parse(raw) as SessionsStartedEvent;
      } catch {
        return;
      }
      void this.pretranslateForSession(event).catch((err) =>
        this.logger.warn(
          `Pre-translation for session ${event.sessionId} failed: ${errorMessage(err)}`,
        ),
      );
    });
  }

  get enabled(): boolean {
    return this.translator.enabled;
  }

  /** 수업 시작: 학생에게 보이는 준비된 강의자료를 수업 언어 전부로 미리 번역. */
  async pretranslateForSession(event: {
    sessionId: string;
    courseId: string;
    targetLocales: string[];
  }): Promise<void> {
    if (!this.enabled || !event.targetLocales?.length) return;
    const materials = await this.materials.find({
      where: [
        {
          courseId: event.courseId,
          sourceType: 'lecture',
          sessionId: event.sessionId,
          previewStatus: 'ready',
        },
        {
          courseId: event.courseId,
          sourceType: 'lecture',
          sessionId: IsNull(),
          previewStatus: 'ready',
        },
      ],
      order: { createdAt: 'ASC' },
    });
    for (const material of materials) {
      this.schedule(material, event.targetLocales);
    }
  }

  /** 수업 중 자료가 준비됨: 그 자료가 보이는 진행 중 수업들의 언어로 미리 번역. */
  async pretranslateMaterial(material: Material): Promise<void> {
    if (!this.enabled || material.sourceType !== 'lecture') return;
    if (material.previewStatus !== 'ready' || !material.previewBlobUrl) return;
    const active = await this.sessions.find({
      where: material.sessionId
        ? { id: material.sessionId, status: 'active' }
        : { courseId: material.courseId, status: 'active' },
    });
    const locales = [...new Set(active.flatMap((s) => s.targetLocales ?? []))];
    if (locales.length) this.schedule(material, locales);
  }

  /** 학생이 보는 페이지. 아직 번역 전이면 우선순위를 높여 바로 번역한다. */
  async getPage(
    material: Material,
    session: Session,
    locale: string,
    page: number,
  ): Promise<SlideTranslationPage> {
    if (!session.targetLocales.includes(locale)) {
      throw new BadRequestException(
        `Locale ${locale} is not enabled for this session`,
      );
    }
    const empty = (status: SlideTranslationStatus, pageCount = 0) => ({
      page,
      pageCount,
      width: 0,
      height: 0,
      status,
      blocks: [],
    });
    if (!this.enabled) return empty('disabled');

    let pages: MaterialPage[];
    try {
      pages = await this.ensurePages(material);
    } catch (err) {
      this.logger.warn(
        `Slide text extraction failed for material ${material.id}: ${errorMessage(err)}`,
      );
      return empty('unavailable');
    }
    const source = pages.find((p) => p.page === page);
    if (!source) {
      throw new BadRequestException(
        `Page ${page} is out of range (1-${pages.length})`,
      );
    }
    const base = {
      page,
      pageCount: pages.length,
      width: source.width,
      height: source.height,
    };
    if (!source.blocks.some((b) => b.translatable)) {
      // 한글이 없거나(영문 슬라이드) 글자 정보가 없는(스캔본) 페이지
      return { ...base, status: 'ready', blocks: [] };
    }
    try {
      const translation = await this.ensureTranslation(
        material,
        source,
        locale,
        'high',
      );
      const blocks: TranslatedSlideBlock[] = [];
      source.blocks.forEach((block, index) => {
        const text = translation.texts[index];
        if (!block.translatable || !text) return;
        const { x, y, w, h, fontSize, maxW, maxH } = block;
        blocks.push({ x, y, w, h, fontSize, maxW, maxH, text });
      });
      return { ...base, status: 'ready', blocks };
    } catch (err) {
      this.logger.warn(
        `Slide translation failed (material ${material.id}, page ${page}, ${locale}): ${errorMessage(err)}`,
      );
      return { ...base, status: 'failed', blocks: [] };
    }
  }

  private schedule(material: Material, locales: string[]): void {
    const key = `${material.id}:${[...locales].sort().join(',')}`;
    if (this.prewarming.has(key)) return;
    this.prewarming.add(key);
    void this.pretranslate(material, locales)
      .catch((err) =>
        this.logger.warn(
          `Pre-translation of material ${material.id} stopped: ${errorMessage(err)}`,
        ),
      )
      .finally(() => this.prewarming.delete(key));
  }

  private async pretranslate(
    material: Material,
    locales: string[],
  ): Promise<void> {
    const pages = await this.ensurePages(material);
    let done = 0;
    let failed = 0;
    // 앞 페이지부터, 페이지마다 모든 언어를 — 수업은 보통 1쪽부터 넘어간다.
    for (const page of pages) {
      if (!page.blocks.some((b) => b.translatable)) continue;
      await Promise.all(
        locales.map(async (locale) => {
          try {
            await this.ensureTranslation(material, page, locale, 'low');
            done++;
          } catch (err) {
            failed++;
            this.logger.warn(
              `Pre-translation failed (material ${material.id}, page ${page.page}, ${locale}): ${errorMessage(err)}`,
            );
          }
        }),
      );
    }
    this.logger.log(
      `Material ${material.id} pre-translated: ${done} page-locale(s) ok, ${failed} failed [${locales.join(', ')}]`,
    );
  }

  /** 페이지 글자 블록. DB 에 없으면 미리보기 PDF 를 받아 추출해 저장한다. */
  private ensurePages(material: Material): Promise<MaterialPage[]> {
    const running = this.extracting.get(material.id);
    if (running) return running;
    const task = (async () => {
      const stored = await this.pages.find({
        where: { materialId: material.id },
        order: { page: 'ASC' },
      });
      if (stored.length) return stored;
      if (material.previewStatus !== 'ready' || !material.previewBlobUrl) {
        throw new Error(`preview is ${material.previewStatus}`);
      }
      const pdf = await this.downloadPdf(material.previewBlobUrl);
      const extracted = await this.extract(pdf);
      const rows = extracted.map((p) =>
        this.pages.create({
          materialId: material.id,
          page: p.page,
          width: p.width,
          height: p.height,
          blocks: p.blocks,
        }),
      );
      try {
        await this.pages.save(rows);
      } catch (err) {
        // 다른 인스턴스가 먼저 저장했으면 그쪽 결과를 쓴다.
        const again = await this.pages.find({
          where: { materialId: material.id },
          order: { page: 'ASC' },
        });
        if (again.length) return again;
        throw err;
      }
      this.logger.log(
        `Material ${material.id}: extracted text from ${rows.length} page(s)`,
      );
      return rows;
    })();
    this.extracting.set(material.id, task);
    void task.then(
      () => this.extracting.delete(material.id),
      () => this.extracting.delete(material.id),
    );
    return task;
  }

  private ensureTranslation(
    material: Material,
    source: MaterialPage,
    locale: string,
    priority: 'high' | 'low',
  ): Promise<MaterialTranslation> {
    const key = `${material.id}:${source.page}:${locale}`;
    const running = this.translating.get(key);
    if (running) return running;
    const task = (async () => {
      const stored = await this.translations.findOne({
        where: { materialId: material.id, page: source.page, locale },
      });
      if (stored) return stored;
      const indexes: number[] = [];
      const texts: string[] = [];
      source.blocks.forEach((block, index) => {
        if (!block.translatable) return;
        indexes.push(index);
        texts.push(block.text);
      });
      const glossary = await this.glossaryHints(
        material.courseId,
        locale,
        texts.join('\n'),
      );
      const translated = await this.limiter.run(priority, () =>
        this.translateWithRetry(texts, locale, glossary),
      );
      const aligned: (string | null)[] = source.blocks.map(() => null);
      indexes.forEach((blockIndex, i) => {
        aligned[blockIndex] = translated[i]?.trim() || null;
      });
      const row = this.translations.create({
        materialId: material.id,
        page: source.page,
        locale,
        texts: aligned,
        model: this.translator.model,
      });
      try {
        return await this.translations.save(row);
      } catch (err) {
        const again = await this.translations.findOne({
          where: { materialId: material.id, page: source.page, locale },
        });
        if (again) return again;
        throw err;
      }
    })();
    this.translating.set(key, task);
    void task.then(
      () => this.translating.delete(key),
      () => this.translating.delete(key),
    );
    return task;
  }

  /** 실패하면 한 번만 다시 시도한다 (일시적인 타임아웃·한도 초과 대비). */
  private async translateWithRetry(
    texts: string[],
    locale: string,
    glossary: GlossaryHint[],
  ): Promise<string[]> {
    try {
      return await this.translator.translate(texts, locale, glossary);
    } catch (err) {
      this.logger.warn(
        `Slide translation attempt failed, retrying once (${locale}): ${errorMessage(err)}`,
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      return this.translator.translate(texts, locale, glossary);
    }
  }

  /** 이 페이지에 실제로 나온 과목 용어집 용어 중 해당 언어 번역이 있는 것. */
  private async glossaryHints(
    courseId: string,
    locale: string,
    pageText: string,
  ): Promise<GlossaryHint[]> {
    const entries = await this.glossaries.find({ where: { courseId } });
    return entries
      .filter((entry) => entry.term && pageText.includes(entry.term))
      .map((entry) => ({
        term: entry.term,
        translation: entry.translations?.[locale] ?? '',
      }))
      .filter((hint) => hint.translation);
  }

  private async downloadPdf(blobUrl: string): Promise<Buffer> {
    const { stream } = await this.blob.download(blobUrl);
    const chunks: Buffer[] = [];
    for await (const chunk of stream as AsyncIterable<Buffer | string>) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    return Buffer.concat(chunks);
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
