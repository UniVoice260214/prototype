import {
  buildSlideBlocks,
  hasHangul,
  startsWithBullet,
  TextPiece,
} from '../slide-text-layout';

function piece(
  text: string,
  x: number,
  y: number,
  width: number,
  height = 14,
): TextPiece {
  return { text, x, y, width, height };
}

const W = 960;
const H = 540;

describe('buildSlideBlocks', () => {
  it('joins pieces on the same baseline into one line', () => {
    const blocks = buildSlideBlocks(
      [piece('1.', 40, 60, 14, 28), piece('정규화', 58, 60, 80, 28)],
      W,
      H,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      text: '1. 정규화',
      x: 40,
      y: 60,
      fontSize: 28,
      translatable: true,
    });
  });

  it('keeps each bullet item as its own block', () => {
    const blocks = buildSlideBlocks(
      [
        piece('• 중심(centroid): 군집의 평균 좌표', 40, 100, 300),
        piece('• 관성(inertia): 거리 제곱의 합', 40, 122, 280),
      ],
      W,
      H,
    );
    expect(blocks.map((b) => b.text)).toEqual([
      '• 중심(centroid): 군집의 평균 좌표',
      '• 관성(inertia): 거리 제곱의 합',
    ]);
  });

  it('merges a wrapped continuation line into the previous block', () => {
    const blocks = buildSlideBlocks(
      [
        piece('- 탐색은 원하는 것을 찾거나 목표 도달에', 44, 236, 320),
        piece('도움이 되는 결과를 추구하는 과정', 52, 254, 260),
      ],
      W,
      H,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toBe(
      '- 탐색은 원하는 것을 찾거나 목표 도달에 도움이 되는 결과를 추구하는 과정',
    );
    expect(blocks[0].h).toBeCloseTo(32);
  });

  it('does not merge a big title with the body text below it', () => {
    const blocks = buildSlideBlocks(
      [
        piece('인공지능 탐색', 40, 60, 200, 28),
        piece('본문 내용', 40, 92, 80, 14),
      ],
      W,
      H,
    );
    expect(blocks).toHaveLength(2);
  });

  it('splits far-apart pieces on one row into separate blocks (table columns)', () => {
    const blocks = buildSlideBlocks(
      [
        piece('전공 RAG', 250, 280, 120, 31),
        piece('강의자료 RAG', 630, 280, 170, 31),
      ],
      W,
      H,
    );
    expect(blocks.map((b) => b.text)).toEqual(['전공 RAG', '강의자료 RAG']);
    // 왼쪽 블록은 오른쪽 블록 앞까지만 넓힐 수 있다
    expect(blocks[0].x + blocks[0].maxW).toBeLessThan(630);
  });

  it('drops duplicated shadow text drawn at almost the same position', () => {
    const blocks = buildSlideBlocks(
      [
        piece('인공지능 개론', 40, 60, 200, 48),
        piece('인공지능 개론', 41.5, 61, 200, 48),
      ],
      W,
      H,
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toBe('인공지능 개론');
  });

  it('marks blocks without Korean as not translatable', () => {
    const blocks = buildSlideBlocks(
      [
        piece('Week10', 40, 30, 50, 12),
        piece('K-평균 군집화', 40, 60, 180, 28),
      ],
      W,
      H,
    );
    expect(blocks.find((b) => b.text === 'Week10')?.translatable).toBe(false);
    expect(blocks.find((b) => b.text === 'K-평균 군집화')?.translatable).toBe(
      true,
    );
  });

  it('gives room down to the next block and to the page margin on the right', () => {
    const [title, body] = buildSlideBlocks(
      [piece('제목', 40, 60, 60, 28), piece('본문', 40, 200, 40, 14)],
      W,
      H,
    );
    expect(title.y + title.maxH).toBeLessThanOrEqual(200);
    expect(title.x + title.maxW).toBeCloseTo(W - W * 0.03);
    expect(body.y + body.maxH).toBeCloseTo(H - W * 0.03);
  });

  it('ignores empty pieces', () => {
    expect(buildSlideBlocks([piece('   ', 0, 0, 10)], W, H)).toEqual([]);
  });
});

describe('text helpers', () => {
  it('detects Hangul', () => {
    expect(hasHangul('정규화')).toBe(true);
    expect(hasHangul('Normalization 1.')).toBe(false);
  });

  it('detects bullet starts', () => {
    expect(startsWithBullet('• 항목')).toBe(true);
    expect(startsWithBullet('1. 정규화')).toBe(true);
    expect(startsWithBullet('(2) 두 번째')).toBe(true);
    expect(startsWithBullet('가. 첫째')).toBe(true);
    expect(startsWithBullet('도움이 되는 결과')).toBe(false);
  });
});
