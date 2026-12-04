import { BadRequestException } from '@nestjs/common';
import { Readable } from 'node:stream';
import { MaterialTranslationService } from '../material-translation.service';
import type { ExtractedPage } from '../slide-text-extractor';
import type { SlideBlock } from '../slide-text-layout';

function block(text: string, translatable = true): SlideBlock {
  return {
    text,
    x: 10,
    y: 20,
    w: 100,
    h: 14,
    fontSize: 14,
    maxW: 300,
    maxH: 40,
    translatable,
  };
}

const PAGES: ExtractedPage[] = [
  {
    page: 1,
    width: 960,
    height: 540,
    blocks: [
      block('Week10', false),
      block('1. 정규화'),
      block('중심(centroid)'),
    ],
  },
  { page: 2, width: 960, height: 540, blocks: [block('Q&A', false)] },
];

const MATERIAL = {
  id: 'm-1',
  courseId: 'course-1',
  sourceType: 'lecture',
  sessionId: null,
  previewStatus: 'ready',
  previewBlobUrl: 'http://blob/previews/x',
} as any;

const SESSION = {
  id: 'session-1',
  courseId: 'course-1',
  targetLocales: ['en-US', 'vi-VN'],
} as any;

/** 저장소를 메모리로 흉내 낸다 (find/findOne/save/create). */
function memoryRepo<T extends Record<string, any>>(rows: T[] = []) {
  // TypeORM IsNull() 은 FindOperator 객체라 따로 처리한다.
  const matches = (row: T, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) =>
      (value as { _type?: string })?._type === 'isNull'
        ? row[key] == null
        : row[key] === value,
    );
  return {
    rows,
    create: jest.fn((entity: T) => ({ ...entity })),
    save: jest.fn(async (entity: T | T[]) => {
      const list = Array.isArray(entity) ? entity : [entity];
      rows.push(...list);
      return entity;
    }),
    find: jest.fn(async (opts: any = {}) => {
      const wheres = Array.isArray(opts.where)
        ? opts.where
        : [opts.where ?? {}];
      return rows.filter((row) => wheres.some((w: any) => matches(row, w)));
    }),
    findOne: jest.fn(
      async (opts: any) => rows.find((row) => matches(row, opts.where)) ?? null,
    ),
  };
}

function setup(
  options: {
    enabled?: boolean;
    translate?: jest.Mock;
    materials?: any[];
    sessions?: any[];
    glossary?: any[];
  } = {},
) {
  const materials = memoryRepo(options.materials ?? []);
  const pages = memoryRepo<any>();
  const translations = memoryRepo<any>();
  const glossaries = memoryRepo(options.glossary ?? []);
  const sessions = memoryRepo(options.sessions ?? []);
  const subscriber = { subscribe: jest.fn(), on: jest.fn() };
  const extract = jest.fn(async () => PAGES);
  const blob = {
    download: jest.fn(async () => ({
      stream: Readable.from([Buffer.from('%PDF-1.4')]),
    })),
  };
  const translate =
    options.translate ??
    jest.fn(async (texts: string[], locale: string) =>
      texts.map((text) => `${locale}:${text}`),
    );
  const translator = {
    enabled: options.enabled ?? true,
    model: 'gpt-4o-mini',
    translate,
  };
  const config = {
    get: jest.fn((key: string) =>
      key === 'MATERIAL_TRANSLATE_CONCURRENCY' ? '2' : undefined,
    ),
  };
  const service = new MaterialTranslationService(
    materials as any,
    pages as any,
    translations as any,
    glossaries as any,
    sessions as any,
    subscriber as any,
    extract,
    blob as any,
    translator as any,
    config as any,
  );
  return { service, extract, translate, pages, translations, blob, subscriber };
}

async function flush(times = 20) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe('MaterialTranslationService.getPage', () => {
  it('translates only Korean blocks and returns them with their positions', async () => {
    const { service, translate } = setup();
    const page = await service.getPage(MATERIAL, SESSION, 'en-US', 1);

    expect(page.status).toBe('ready');
    expect(page.pageCount).toBe(2);
    expect(page.width).toBe(960);
    expect(page.blocks.map((b) => b.text)).toEqual([
      'en-US:1. 정규화',
      'en-US:중심(centroid)',
    ]);
    expect(page.blocks[0]).toMatchObject({ x: 10, y: 20, maxW: 300 });
    expect(translate).toHaveBeenCalledWith(
      ['1. 정규화', '중심(centroid)'],
      'en-US',
      [],
    );
  });

  it('extracts the PDF once and reuses stored pages and translations', async () => {
    const { service, extract, translate, blob } = setup();
    await Promise.all([
      service.getPage(MATERIAL, SESSION, 'en-US', 1),
      service.getPage(MATERIAL, SESSION, 'en-US', 1),
    ]);
    await service.getPage(MATERIAL, SESSION, 'en-US', 1);

    expect(blob.download).toHaveBeenCalledTimes(1);
    expect(extract).toHaveBeenCalledTimes(1);
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('does not call the translator for a page without Korean text', async () => {
    const { service, translate } = setup();
    const page = await service.getPage(MATERIAL, SESSION, 'en-US', 2);
    expect(page).toMatchObject({ status: 'ready', blocks: [] });
    expect(translate).not.toHaveBeenCalled();
  });

  it('rejects a locale the session does not translate to', async () => {
    const { service } = setup();
    await expect(
      service.getPage(MATERIAL, SESSION, 'ja-JP', 1),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a page outside the document', async () => {
    const { service } = setup();
    await expect(
      service.getPage(MATERIAL, SESSION, 'en-US', 9),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reports disabled when there are no translation credentials', async () => {
    const { service, extract } = setup({ enabled: false });
    const page = await service.getPage(MATERIAL, SESSION, 'en-US', 1);
    expect(page.status).toBe('disabled');
    expect(extract).not.toHaveBeenCalled();
  });

  it('reports unavailable when the PDF text cannot be read', async () => {
    const { service, extract } = setup();
    extract.mockRejectedValueOnce(new Error('bad pdf'));
    const page = await service.getPage(MATERIAL, SESSION, 'en-US', 1);
    expect(page.status).toBe('unavailable');
  });

  it('retries a failed translation once before giving up', async () => {
    const translate = jest
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(['1. Normalization', 'Centroid']);
    const { service } = setup({ translate });
    const page = await service.getPage(MATERIAL, SESSION, 'en-US', 1);
    expect(translate).toHaveBeenCalledTimes(2);
    expect(page.blocks.map((b) => b.text)).toEqual([
      '1. Normalization',
      'Centroid',
    ]);
  });

  it('returns failed (and stores nothing) when the retry also fails', async () => {
    const translate = jest.fn().mockRejectedValue(new Error('429'));
    const { service, translations } = setup({ translate });
    const page = await service.getPage(MATERIAL, SESSION, 'en-US', 1);
    expect(page.status).toBe('failed');
    expect(translations.rows).toHaveLength(0);
    // 다음 요청에서 다시 시도한다
    translate.mockResolvedValue(['a', 'b']);
    const again = await service.getPage(MATERIAL, SESSION, 'en-US', 1);
    expect(again.status).toBe('ready');
  });

  it('passes course glossary terms that appear on the page', async () => {
    const { service, translate } = setup({
      glossary: [
        {
          courseId: 'course-1',
          term: '중심',
          translations: { 'en-US': 'Centroid' },
        },
        {
          courseId: 'course-1',
          term: '관성',
          translations: { 'en-US': 'Inertia' },
        },
        {
          courseId: 'course-1',
          term: '정규화',
          translations: { 'vi-VN': 'Chuẩn hóa' },
        },
      ],
    });
    await service.getPage(MATERIAL, SESSION, 'en-US', 1);
    expect(translate).toHaveBeenCalledWith(expect.any(Array), 'en-US', [
      { term: '중심', translation: 'Centroid' },
    ]);
  });
});

describe('MaterialTranslationService pre-translation', () => {
  it('translates every page with Korean into all session locales when a class starts', async () => {
    const { service, translate, translations } = setup({
      materials: [MATERIAL],
    });
    await service.pretranslateForSession({
      sessionId: 'session-1',
      courseId: 'course-1',
      targetLocales: ['en-US', 'vi-VN'],
    });
    await flush();

    expect(translate).toHaveBeenCalledTimes(2); // page 1 × 2 locales (page 2 has no Korean)
    expect(translations.rows.map((r) => r.locale).sort()).toEqual([
      'en-US',
      'vi-VN',
    ]);
    // 블록 순서와 1:1 — 번역 대상이 아닌 블록은 null
    expect(translations.rows[0].texts[0]).toBeNull();
  });

  it('pre-translates a newly ready material for the active sessions of its course', async () => {
    const { service, translate } = setup({
      sessions: [
        {
          id: 's-1',
          courseId: 'course-1',
          status: 'active',
          targetLocales: ['en-US'],
        },
      ],
    });
    await service.pretranslateMaterial(MATERIAL);
    await flush();
    expect(translate).toHaveBeenCalledWith(expect.any(Array), 'en-US', []);
  });

  it('skips materials that are not lecture slides or not ready', async () => {
    const { service, translate } = setup({
      sessions: [
        {
          id: 's-1',
          courseId: 'course-1',
          status: 'active',
          targetLocales: ['en-US'],
        },
      ],
    });
    await service.pretranslateMaterial({ ...MATERIAL, sourceType: 'major' });
    await service.pretranslateMaterial({
      ...MATERIAL,
      previewStatus: 'pending',
      previewBlobUrl: null,
    });
    await flush();
    expect(translate).not.toHaveBeenCalled();
  });

  it('subscribes to sessions.started on startup', async () => {
    const { service, subscriber } = setup();
    await service.onModuleInit();
    expect(subscriber.subscribe).toHaveBeenCalledWith('sessions.started');
  });
});
