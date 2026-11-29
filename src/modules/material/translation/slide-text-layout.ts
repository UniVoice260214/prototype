/**
 * PDF 페이지의 텍스트 조각(pdf.js getTextContent 결과)을 슬라이드 번역 단위인
 * "블록"으로 묶는다. 좌표는 모두 scale=1 뷰포트 기준(좌상단 원점, PDF pt)이라
 * 학생 화면은 렌더 배율만 곱해서 같은 자리에 번역문을 덮어 그릴 수 있다.
 *
 * 묶는 규칙
 *  1. 같은 높이·비슷한 글자 크기·가까운 간격의 조각 → 한 줄
 *     (간격이 넓으면 표의 열처럼 다른 줄로 본다)
 *  2. 바로 아래 줄이 같은 글자 크기이고 새 글머리(•, -, 1. 등)로 시작하지 않으면
 *     줄바꿈된 문단으로 보고 한 블록에 합친다. 글머리 항목은 각자 블록이다.
 */

export interface TextPiece {
  text: string;
  /** 좌상단 x */
  x: number;
  /** 좌상단 y (글자 윗선) */
  y: number;
  width: number;
  /** 글자 높이 ≈ 글자 크기 */
  height: number;
}

export interface SlideBlock {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 블록 첫 줄의 글자 크기 (pt) */
  fontSize: number;
  /** 번역문이 길어질 때 오른쪽으로 넓힐 수 있는 최대 폭 */
  maxW: number;
  /** 아래로 늘릴 수 있는 최대 높이 */
  maxH: number;
  /** 한글이 있어 번역 대상인지 */
  translatable: boolean;
}

interface Line {
  pieces: TextPiece[];
  x: number;
  y: number;
  right: number;
  bottom: number;
  fontSize: number;
}

const HANGUL = /[ㄱ-ㆎ가-힣]/;
// 새 항목의 시작으로 볼 글머리: 기호 글머리, "1." "1)" "(1)" "가." "①" 등
const BULLET_START =
  /^\s*(?:[•●○◦▪▫■□◆◇▶▷►‣⁃∙·\-–—*※✓✔]|\(?\d{1,2}[.)]|\(?[가-힣][.)]\s|[①-⑳]|[A-Za-z][.)]\s)/;

export function hasHangul(text: string): boolean {
  return HANGUL.test(text);
}

export function startsWithBullet(text: string): boolean {
  return BULLET_START.test(text);
}

export function buildSlideBlocks(
  pieces: TextPiece[],
  pageWidth: number,
  pageHeight: number,
): SlideBlock[] {
  const usable = dedupe(
    pieces
      .filter((p) => p.text.trim() && p.height > 0 && p.width >= 0)
      .sort((a, b) => a.y - b.y || a.x - b.x),
  );
  const lines = groupLines(usable);
  const blocks = groupBlocks(lines).map((group) => toBlock(group));
  return withRoom(blocks, pageWidth, pageHeight);
}

/**
 * 그림자·외곽선 효과로 같은 글자를 살짝 비켜 두 번 그린 PDF 가 흔하다.
 * 같은 글자가 거의 같은 자리에 또 있으면 하나만 남긴다.
 */
function dedupe(pieces: TextPiece[]): TextPiece[] {
  const kept: TextPiece[] = [];
  for (const piece of pieces) {
    const tolerance = piece.height * 0.25;
    const duplicate = kept.some(
      (other) =>
        other.text === piece.text &&
        Math.abs(other.x - piece.x) <= tolerance &&
        Math.abs(other.y - piece.y) <= tolerance,
    );
    if (!duplicate) kept.push(piece);
  }
  return kept;
}

function groupLines(pieces: TextPiece[]): Line[] {
  const lines: Line[] = [];
  for (const piece of pieces) {
    const line = lines.find((candidate) => sameLine(candidate, piece));
    if (line) {
      line.pieces.push(piece);
      line.x = Math.min(line.x, piece.x);
      line.y = Math.min(line.y, piece.y);
      line.right = Math.max(line.right, piece.x + piece.width);
      line.bottom = Math.max(line.bottom, piece.y + piece.height);
    } else {
      lines.push({
        pieces: [piece],
        x: piece.x,
        y: piece.y,
        right: piece.x + piece.width,
        bottom: piece.y + piece.height,
        fontSize: piece.height,
      });
    }
  }
  for (const line of lines) line.pieces.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => a.y - b.y || a.x - b.x);
}

function sameLine(line: Line, piece: TextPiece): boolean {
  const size = Math.max(line.fontSize, piece.height);
  const ratio =
    Math.max(line.fontSize, piece.height) /
    Math.max(1e-6, Math.min(line.fontSize, piece.height));
  if (ratio > 1.6) return false;
  const lineMid = (line.y + line.bottom) / 2;
  const pieceMid = piece.y + piece.height / 2;
  if (Math.abs(lineMid - pieceMid) > size * 0.5) return false;
  // 좌우로 너무 떨어져 있으면 (표의 다른 열 등) 다른 줄
  const gap =
    piece.x >= line.right
      ? piece.x - line.right
      : line.x - (piece.x + piece.width);
  return gap <= size * 2;
}

function groupBlocks(lines: Line[]): Line[][] {
  const blocks: Line[][] = [];
  const used = new Set<Line>();
  for (const line of lines) {
    if (used.has(line)) continue;
    used.add(line);
    const group = [line];
    let last = line;
    for (const next of lines) {
      if (used.has(next) || next.y <= last.y) continue;
      if (!continues(group[0], last, next)) continue;
      used.add(next);
      group.push(next);
      last = next;
    }
    blocks.push(group);
  }
  return blocks;
}

/** next 가 last 의 줄바꿈된 이어지는 줄인가. */
function continues(first: Line, last: Line, next: Line): boolean {
  const size = last.fontSize;
  const ratio =
    Math.max(size, next.fontSize) /
    Math.max(1e-6, Math.min(size, next.fontSize));
  if (ratio > 1.2) return false;
  const gap = next.y - last.bottom;
  if (gap < -size * 0.3 || gap > size * 0.8) return false;
  if (startsWithBullet(lineText(next))) return false;
  // 가로 범위가 겹쳐야 하고, 왼쪽 시작이 블록 첫 줄보다 크게 왼쪽이면 다른 항목
  if (next.x > last.right || next.right < first.x) return false;
  if (next.x < first.x - size * 1.5) return false;
  return true;
}

function lineText(line: Line): string {
  let text = '';
  let prevRight: number | null = null;
  for (const piece of line.pieces) {
    // 공백 글자가 따로 없는 PDF 도 있어, 글자 크기의 12% 넘게 벌어지면 띄어쓴다.
    if (prevRight !== null && piece.x - prevRight > piece.height * 0.12) {
      if (!text.endsWith(' ') && !piece.text.startsWith(' ')) text += ' ';
    }
    text += piece.text;
    prevRight = piece.x + piece.width;
  }
  return text.replace(/\s+/g, ' ').trim();
}

function toBlock(group: Line[]): SlideBlock {
  const x = Math.min(...group.map((l) => l.x));
  const y = Math.min(...group.map((l) => l.y));
  const right = Math.max(...group.map((l) => l.right));
  const bottom = Math.max(...group.map((l) => l.bottom));
  const text = group.map(lineText).join(' ').replace(/\s+/g, ' ').trim();
  return {
    text,
    x: round(x),
    y: round(y),
    w: round(right - x),
    h: round(bottom - y),
    fontSize: round(group[0].fontSize),
    maxW: 0,
    maxH: 0,
    translatable: hasHangul(text),
  };
}

/** 번역문이 길어질 때 옆·아래 블록을 침범하지 않는 선에서 넓힐 수 있는 크기. */
function withRoom(
  blocks: SlideBlock[],
  pageWidth: number,
  pageHeight: number,
): SlideBlock[] {
  const margin = pageWidth * 0.03;
  return blocks.map((block) => {
    let rightLimit = pageWidth - margin;
    let bottomLimit = pageHeight - margin;
    for (const other of blocks) {
      if (other === block) continue;
      const rowOverlap =
        other.y < block.y + block.h && other.y + other.h > block.y;
      if (rowOverlap && other.x >= block.x + block.w - 1) {
        rightLimit = Math.min(rightLimit, other.x - block.fontSize * 0.5);
      }
      const colOverlap =
        other.x < block.x + block.w && other.x + other.w > block.x;
      if (colOverlap && other.y >= block.y + block.h - 1) {
        bottomLimit = Math.min(bottomLimit, other.y - block.fontSize * 0.2);
      }
    }
    return {
      ...block,
      maxW: round(Math.max(block.w, rightLimit - block.x)),
      maxH: round(Math.max(block.h, bottomLimit - block.y)),
    };
  });
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
