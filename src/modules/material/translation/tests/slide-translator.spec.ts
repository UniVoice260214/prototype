import { SlideTranslationError, SlideTranslator } from '../slide-translator';

function config(values: Record<string, string>) {
  return { get: jest.fn((key: string) => values[key]) } as any;
}

function withFakeClient(content: string) {
  const translator = new SlideTranslator(
    config({ OPENAI_API_KEY: 'sk-test', OPENAI_MODEL: 'gpt-4o-mini' }),
  );
  const create = jest.fn(async () => ({
    choices: [{ message: { content } }],
  }));
  (translator as any).client = { chat: { completions: { create } } };
  return { translator, create };
}

describe('SlideTranslator', () => {
  it('is disabled without an API key', () => {
    const translator = new SlideTranslator(config({}));
    expect(translator.enabled).toBe(false);
  });

  it('is disabled when MATERIAL_TRANSLATE_ENABLED=false', () => {
    const translator = new SlideTranslator(
      config({
        OPENAI_API_KEY: 'sk-test',
        MATERIAL_TRANSLATE_ENABLED: 'false',
      }),
    );
    expect(translator.enabled).toBe(false);
  });

  it('prefers MATERIAL_TRANSLATE_MODEL over OPENAI_MODEL', () => {
    const translator = new SlideTranslator(
      config({
        OPENAI_API_KEY: 'sk-test',
        OPENAI_MODEL: 'gpt-4o-mini',
        MATERIAL_TRANSLATE_MODEL: 'other-model',
      }),
    );
    expect(translator.model).toBe('other-model');
  });

  it('returns translations in input order and sends glossary hints', async () => {
    const { translator, create } = withFakeClient(
      JSON.stringify({ translations: ['1. Normalization', 'Centroid'] }),
    );
    const result = await translator.translate(['1. 정규화', '중심'], 'en-US', [
      { term: '중심', translation: 'Centroid' },
    ]);
    expect(result).toEqual(['1. Normalization', 'Centroid']);
    const request = (create.mock.calls[0] as any[])[0];
    expect(request.model).toBe('gpt-4o-mini');
    expect(request.response_format.json_schema.strict).toBe(true);
    const user = request.messages[1].content as string;
    expect(user).toContain('중심 → Centroid');
    expect(user).toContain(JSON.stringify(['1. 정규화', '중심']));
    expect(request.messages[0].content).toContain('English (en-US)');
  });

  it('fails when the model returns a different number of items', async () => {
    const { translator } = withFakeClient(
      JSON.stringify({ translations: ['only one'] }),
    );
    await expect(
      translator.translate(['하나', '둘'], 'en-US', []),
    ).rejects.toBeInstanceOf(SlideTranslationError);
  });

  it('fails on a non-JSON response', async () => {
    const { translator } = withFakeClient('not json');
    await expect(
      translator.translate(['하나'], 'en-US', []),
    ).rejects.toBeInstanceOf(SlideTranslationError);
  });

  it('does not call the API for an empty page', async () => {
    const { translator, create } = withFakeClient('{}');
    await expect(translator.translate([], 'en-US', [])).resolves.toEqual([]);
    expect(create).not.toHaveBeenCalled();
  });
});
