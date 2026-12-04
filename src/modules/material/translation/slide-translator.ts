import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AzureOpenAI, OpenAI } from 'openai';

/** 프롬프트에 넣을 언어 이름. 모델이 로케일 코드보다 이름을 더 정확히 따른다. */
const LOCALE_NAMES: Record<string, string> = {
  'en-US': 'English',
  'zh-CN': 'Simplified Chinese',
  'zh-TW': 'Traditional Chinese (Taiwan)',
  'vi-VN': 'Vietnamese',
  'mn-MN': 'Mongolian (Cyrillic script)',
  'ja-JP': 'Japanese',
  'uk-UA': 'Ukrainian',
};

export interface GlossaryHint {
  term: string;
  translation: string;
}

export class SlideTranslationError extends Error {}

/**
 * 슬라이드 한 페이지의 글자 블록들을 한 번의 호출로 번역한다. 입력과 같은 개수·순서의
 * 배열을 JSON Schema(strict)로 강제하고, 개수가 어긋나면 실패로 본다.
 * 자막 워커(ai-worker)와 같은 OPENAI_* / AZURE_OPENAI_* 설정을 쓴다.
 */
@Injectable()
export class SlideTranslator {
  private readonly logger = new Logger(SlideTranslator.name);
  private readonly client: OpenAI | null;
  readonly model: string;
  private readonly timeoutMs: number;

  constructor(config: ConfigService) {
    const provider = (
      config.get<string>('TRANSLATE_PROVIDER') ?? 'openai'
    ).toLowerCase();
    const enabled =
      (config.get<string>('MATERIAL_TRANSLATE_ENABLED') ?? 'true') !== 'false';
    this.timeoutMs = Number(
      config.get<string>('MATERIAL_TRANSLATE_TIMEOUT_MS') ?? '30000',
    );
    if (provider === 'azure') {
      const endpoint = config.get<string>('AZURE_OPENAI_ENDPOINT');
      const apiKey = config.get<string>('AZURE_OPENAI_API_KEY');
      const deployment = config.get<string>('AZURE_OPENAI_DEPLOYMENT');
      this.model =
        config.get<string>('MATERIAL_TRANSLATE_MODEL') || deployment || '';
      this.client =
        enabled && endpoint && apiKey && this.model
          ? new AzureOpenAI({
              endpoint,
              apiKey,
              deployment: this.model,
              apiVersion:
                config.get<string>('AZURE_OPENAI_API_VERSION') ??
                '2024-08-01-preview',
              maxRetries: 1,
            })
          : null;
    } else {
      const apiKey = config.get<string>('OPENAI_API_KEY');
      this.model =
        config.get<string>('MATERIAL_TRANSLATE_MODEL') ||
        config.get<string>('OPENAI_MODEL') ||
        'gpt-4o-mini';
      this.client =
        enabled && apiKey ? new OpenAI({ apiKey, maxRetries: 1 }) : null;
    }
    if (!this.client) {
      this.logger.warn(
        'Slide translation disabled (no OpenAI credentials or MATERIAL_TRANSLATE_ENABLED=false)',
      );
    }
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  async translate(
    texts: string[],
    locale: string,
    glossary: GlossaryHint[],
  ): Promise<string[]> {
    if (!this.client) throw new SlideTranslationError('translation disabled');
    if (!texts.length) return [];
    const language = LOCALE_NAMES[locale] ?? locale;
    const system = [
      'You translate Korean university lecture slides for international students.',
      `Translate each item of the input JSON array into ${language} (${locale}).`,
      'Return exactly one translation per input item, in the same order.',
      'Keep it as short as slide text: no explanations, no added words.',
      'Keep numbering, bullet symbols, punctuation style, numbers, formulas, code, URLs and English terms as they are.',
      'If an item mixes Korean and English (e.g. "중심(centroid)"), translate only the Korean part.',
      'Items are separate slide elements; translate each on its own, but you may use the others as context.',
    ].join('\n');
    const blocks = [`Items:\n${JSON.stringify(texts)}`];
    if (glossary.length) {
      blocks.unshift(
        [
          'Use these course glossary translations for the terms:',
          ...glossary.map((g) => `- ${g.term} → ${g.translation}`),
        ].join('\n'),
      );
    }
    const response = await this.client.chat.completions.create(
      {
        model: this.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: blocks.join('\n\n') },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'slide_translations',
            strict: true,
            schema: {
              type: 'object',
              properties: {
                translations: { type: 'array', items: { type: 'string' } },
              },
              required: ['translations'],
              additionalProperties: false,
            },
          },
        },
      },
      { timeout: this.timeoutMs },
    );
    const content = response.choices[0]?.message?.content ?? '';
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new SlideTranslationError('response is not JSON');
    }
    const translations = (parsed as { translations?: unknown }).translations;
    if (
      !Array.isArray(translations) ||
      translations.length !== texts.length ||
      translations.some((t) => typeof t !== 'string')
    ) {
      throw new SlideTranslationError(
        `expected ${texts.length} translations, got ${Array.isArray(translations) ? translations.length : 'none'}`,
      );
    }
    return translations as string[];
  }
}
