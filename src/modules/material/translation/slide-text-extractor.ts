import { join } from 'node:path';
import { buildSlideBlocks, SlideBlock, TextPiece } from './slide-text-layout';

export interface ExtractedPage {
  page: number;
  width: number;
  height: number;
  blocks: SlideBlock[];
}

/** 여기서 쓰는 pdf.js API 만 좁게 정의한다 (pdfjs-dist 는 ESM 이라 타입을 import 하기 어렵다). */
type Matrix = number[];

interface PdfTextItem {
  str?: unknown;
  transform: Matrix;
  width: number;
}

interface PdfViewport {
  width: number;
  height: number;
  scale: number;
  transform: Matrix;
}

interface PdfPage {
  getViewport(options: { scale: number }): PdfViewport;
  getTextContent(): Promise<{ items: PdfTextItem[] }>;
  cleanup(): void;
}

interface PdfDocument {
  numPages: number;
  getPage(index: number): Promise<PdfPage>;
  destroy(): Promise<void>;
}

interface PdfJs {
  getDocument(options: Record<string, unknown>): {
    promise: Promise<PdfDocument>;
  };
  Util: { transform(a: Matrix, b: Matrix): Matrix };
}

let pdfjsPromise: Promise<PdfJs> | null = null;

/**
 * pdfjs-dist 는 ESM 전용인데 Nest 빌드는 CommonJS 다. TypeScript 가 import() 를
 * require() 로 바꾸지 않도록 Function 으로 감싼다. 학생 화면과 같은 legacy 빌드를
 * 써서 좌표 계산이 브라우저와 똑같다. 인자는 고정 문자열이라 사용자 입력이 들어가지 않는다.
 */
function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const dynamicImport = new Function('s', 'return import(s)') as (
      s: string,
    ) => Promise<PdfJs>;
    pdfjsPromise = dynamicImport('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
  }
  return pdfjsPromise;
}

function pdfjsAsset(dir: string): string {
  // Node 용 pdf.js 는 URL 이 아니라 파일 경로로 읽는다. 끝의 / 가 없으면
  // 파일명을 디렉터리에 붙이지 못한다.
  return `${join(process.cwd(), 'node_modules', 'pdfjs-dist', dir).replace(/\\/g, '/')}/`;
}

/** 페이지별 글자 블록과 위치. 글자 정보가 없는 페이지(스캔본)는 blocks 가 빈 배열. */
export async function extractSlidePages(pdf: Buffer): Promise<ExtractedPage[]> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(pdf),
    cMapUrl: pdfjsAsset('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: pdfjsAsset('standard_fonts'),
    // 서버에서는 글자만 읽는다 — 폰트를 실제로 그릴 일이 없다.
    disableFontFace: true,
    useSystemFonts: false,
    isEvalSupported: false,
  }).promise;
  try {
    const pages: ExtractedPage[] = [];
    for (let index = 1; index <= doc.numPages; index++) {
      const page = await doc.getPage(index);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const pieces: TextPiece[] = [];
      for (const item of content.items) {
        if (typeof item.str !== 'string' || !item.str.trim()) continue;
        const tx = pdfjs.Util.transform(viewport.transform, item.transform);
        // 회전·세로쓰기 글자는 덮어 그릴 수 없으니 건너뛴다.
        if (Math.abs(tx[1]) > 0.01 * Math.abs(tx[0]) + 0.01) continue;
        const height = Math.hypot(tx[2], tx[3]);
        if (!height) continue;
        pieces.push({
          text: item.str,
          x: tx[4],
          y: tx[5] - height,
          width: item.width * viewport.scale,
          height,
        });
      }
      pages.push({
        page: index,
        width: viewport.width,
        height: viewport.height,
        blocks: buildSlideBlocks(pieces, viewport.width, viewport.height),
      });
      page.cleanup();
    }
    return pages;
  } finally {
    await doc.destroy();
  }
}
