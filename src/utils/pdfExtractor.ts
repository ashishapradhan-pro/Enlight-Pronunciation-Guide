import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import type { CustomPdfDeck, Difficulty, PracticeSentence } from '../types';
import { countWords } from '../data/sentences';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const MAX_PDF_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_EXTRACTED_PAGES = 60;
const MAX_VISUAL_PAGES = 12;
const MAX_EXTRACTED_SENTENCES = 250;
const MAX_SENTENCE_CHARS = 260;
const MAX_RENDER_DIMENSION = 1280;

export interface ExtractPdfOptions {
  forceVisual?: boolean;
  onProgress?: (status: string) => void;
}

interface PositionedTextRun {
  str: string;
  x: number;
  y: number;
  width: number;
  fontHeight: number;
  hasEOL: boolean;
}

interface TextLine {
  y: number;
  fontHeight: number;
  runs: PositionedTextRun[];
}

interface TextQualityResult {
  isEmpty: boolean;
  isGarbled: boolean;
  reason: string;
}

const COMMON_ENGLISH_WORDS = new Set([
  'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'it', 'for', 'not', 'on', 'with',
  'he', 'as', 'you', 'do', 'at', 'this', 'but', 'his', 'by', 'from', 'they', 'we', 'say', 'her',
  'she', 'or', 'an', 'will', 'my', 'one', 'all', 'would', 'there', 'their', 'what', 'so', 'up',
  'out', 'if', 'about', 'who', 'get', 'which', 'go', 'me', 'when', 'make', 'can', 'like', 'time',
  'no', 'just', 'him', 'know', 'take', 'people', 'into', 'year', 'your', 'good', 'some', 'could',
  'them', 'see', 'other', 'than', 'then', 'now', 'look', 'only', 'come', 'its', 'over', 'think',
  'also', 'back', 'after', 'use', 'two', 'how', 'our', 'work', 'first', 'well', 'way', 'even',
  'new', 'want', 'because', 'any', 'these', 'give', 'day', 'most', 'us', 'is', 'are', 'was',
  'were', 'been', 'has', 'had', 'may', 'must', 'should', 'read', 'word', 'words', 'sentence',
  'sentences', 'english', 'practice', 'speak', 'page', 'unit', 'chapter', 'lesson', 'question',
  'answer', 'example', 'story', 'name', 'very', 'more', 'here', 'each', 'many', 'such', 'where',
]);

function getDifficultyFromWords(words: number): Difficulty {
  if (words > 14) return 'Challenge';
  if (words > 8) return 'Moderate';
  return 'Easy';
}

function normalizeRawChunk(raw: string): string {
  return raw
    // Convert ligatures (fi, fl, ff, ffi, ffl), full-width ASCII, compatibility forms
    .normalize('NFKC')
    // Remove invisible zero-width joiners/BOM
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    // Normalize fancy spaces to regular ASCII space
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    // Normalize curly quotes for consistent pronunciation word matching
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

function cleanDisplayText(raw: string): string {
  return raw
    // Remove soft hyphens inside wrapped words
    .replace(/\u00AD/g, '')
    // Repair words hyphenated across line breaks
    .replace(/([a-zA-Z]{2,})-\s*\n\s*([a-zA-Z]{2,})/g, '$1$2')
    // Collapse newlines & repeated spaces
    .replace(/\r?\n+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function isObjectTextItem(item: unknown): item is {
  str: string;
  transform: number[];
  width?: number;
  height?: number;
  hasEOL?: boolean;
} {
  return (
    typeof item === 'object' &&
    item !== null &&
    'str' in item &&
    typeof (item as { str?: unknown }).str === 'string' &&
    'transform' in item &&
    Array.isArray((item as { transform?: unknown }).transform)
  );
}

/**
 * Reconstructs readable lines & paragraphs from PDF.js TextItem geometry
 * so kerning-split glyph runs merge cleanly without inserting spurious spaces.
 */
function reconstructPageText(items: unknown[]): string {
  const runs: PositionedTextRun[] = [];

  for (const rawItem of items) {
    if (!isObjectTextItem(rawItem)) continue;
    const normalized = normalizeRawChunk(rawItem.str);
    if (!normalized) continue;

    const t = rawItem.transform;
    const x = Number(t[4]) || 0;
    const y = Number(t[5]) || 0;
    const scaleY = Math.hypot(Number(t[2]) || 0, Number(t[3]) || 0);
    const scaleX = Math.hypot(Number(t[0]) || 0, Number(t[1]) || 0);
    const fontHeight = Math.max(4, scaleY || rawItem.height || scaleX || 10);
    const width = Math.max(0, Number(rawItem.width) || 0);

    if (!normalized.trim() && !rawItem.hasEOL) {
      continue;
    }

    runs.push({
      str: normalized,
      x,
      y,
      width,
      fontHeight,
      hasEOL: Boolean(rawItem.hasEOL),
    });
  }

  if (runs.length === 0) return '';

  // Sort top-to-bottom (PDF Y grows upward), then left-to-right
  runs.sort((a, b) => {
    const tol = Math.min(a.fontHeight, b.fontHeight) * 0.45;
    if (Math.abs(a.y - b.y) > tol) return b.y - a.y;
    return a.x - b.x;
  });

  // Group into visual lines based on Y baseline proximity
  const lines: TextLine[] = [];
  for (const run of runs) {
    const prevLine = lines[lines.length - 1];
    if (prevLine) {
      const tol = Math.max(prevLine.fontHeight, run.fontHeight) * 0.45;
      if (Math.abs(run.y - prevLine.y) <= tol) {
        prevLine.runs.push(run);
        prevLine.fontHeight = Math.max(prevLine.fontHeight, run.fontHeight);
        continue;
      }
    }
    lines.push({
      y: run.y,
      fontHeight: run.fontHeight,
      runs: [run],
    });
  }

  // Build line strings using actual X-gaps between adjacent runs
  const lineStrings: Array<{ y: number; fontHeight: number; text: string }> = [];

  for (const line of lines) {
    line.runs.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEndX = -Infinity;
    let prevFontHeight = line.fontHeight;
    let prevText = '';

    for (const run of line.runs) {
      const chunk = run.str;
      if (!chunk.trim()) continue;

      if (!text) {
        text = chunk;
      } else {
        const gap = run.x - prevEndX;
        const refSize = Math.min(prevFontHeight, run.fontHeight);
        const alreadySpaced = /\s$/.test(text) || /^\s/.test(chunk);

        // Skip duplicated faux-bold / drop-shadow glyph overlays
        const isDuplicateOverlay =
          gap < -refSize * 0.25 &&
          prevText.trim() === chunk.trim() &&
          chunk.trim().length > 0;

        if (isDuplicateOverlay) {
          continue;
        }

        if (alreadySpaced) {
          text += chunk;
        } else if (gap > refSize * 0.16) {
          text += ` ${chunk}`;
        } else {
          text += chunk;
        }
      }

      prevEndX = Math.max(prevEndX, run.x + run.width);
      prevFontHeight = run.fontHeight;
      prevText = chunk;
    }

    const trimmedLine = text.replace(/[ \t]+/g, ' ').trim();
    if (trimmedLine) {
      lineStrings.push({ y: line.y, fontHeight: line.fontHeight, text: trimmedLine });
    }
  }

  if (lineStrings.length === 0) return '';

  // Join lines with paragraph breaks on larger vertical gaps
  const parts: string[] = [lineStrings[0].text];
  for (let i = 1; i < lineStrings.length; i++) {
    const prev = lineStrings[i - 1];
    const curr = lineStrings[i];
    const verticalGap = Math.abs(prev.y - curr.y);
    const refHeight = Math.max(prev.fontHeight, curr.fontHeight);

    if (verticalGap > refHeight * 1.75) {
      parts.push('\n\n', curr.text);
    } else {
      parts.push('\n', curr.text);
    }
  }

  return parts.join('');
}

/**
 * Detects empty, scanned, mojibake, CID-token, or broken-ToUnicode garbled PDF text.
 */
function assessPageTextQuality(rawText: string): TextQualityResult {
  const nonSpace = rawText.replace(/\s+/g, '');
  if (!nonSpace) {
    return { isEmpty: true, isGarbled: false, reason: 'No embedded text found' };
  }

  const asciiLetters = (rawText.match(/[a-zA-Z]/g) || []).length;
  const unicodeLetters = (rawText.match(/\p{L}/gu) || []).length;
  if (unicodeLetters < 12) {
    return { isEmpty: true, isGarbled: false, reason: 'Too little embedded text' };
  }

  // Literal CID placeholders from undecoded composite fonts
  const cidMatches = rawText.match(/(?:\(cid:\d+\)|\/cid\d+)/gi) || [];
  if (cidMatches.length >= 2 || (cidMatches.length >= 1 && nonSpace.length < 150)) {
    return { isEmpty: false, isGarbled: true, reason: 'Undecoded CID font codes detected' };
  }

  // Replacement glyphs, Private Use Area characters, or binary control bytes
  const badChars = (
    rawText.match(/[\uFFFD\uE000-\uF8FF\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g) || []
  ).length;
  if (badChars >= 2 || badChars / nonSpace.length > 0.008) {
    return { isEmpty: false, isGarbled: true, reason: 'Unmapped font glyphs detected' };
  }

  // Classic UTF-8-as-Latin-1 mojibake
  const mojibake = (
    rawText.match(/(?:Ã[\u0080-\u00BF]|â€[\u0080-\u00BF™œ”’–—]|Â[\u00A0-\u00BF])/g) || []
  ).length;
  if (mojibake >= 2 || mojibake / nonSpace.length > 0.01) {
    return { isEmpty: false, isGarbled: true, reason: 'Text encoding mismatch detected' };
  }

  // Unexpected non-prose Unicode glyphs (math/box/symbol soup or shifted codepoints)
  const weirdChars = (
    rawText.match(/[^\u0020-\u007E\u00A0-\u00FF\u2010-\u2027\u2030-\u203A\u2122\s]/g) || []
  ).length;
  if (weirdChars / nonSpace.length > 0.04 && asciiLetters / unicodeLetters > 0.25) {
    return { isEmpty: false, isGarbled: true, reason: 'Unusual character symbols detected' };
  }

  // Punctuation/symbols injected inside words (dead giveaway for shifted ToUnicode CMaps)
  const words = rawText.split(/\s+/).filter(Boolean);
  const internalSymbolHits = (
    rawText.match(/[a-zA-Z][#$%&*@^~`\\|<>+={}_]+[a-zA-Z]/g) || []
  ).length;
  if (internalSymbolHits >= 3 || (words.length >= 10 && internalSymbolHits / words.length > 0.03)) {
    return { isEmpty: false, isGarbled: true, reason: 'Corrupted font encoding detected' };
  }

  // Extremely low alphabetic density on prose-length pages
  if (nonSpace.length >= 40 && unicodeLetters / nonSpace.length < 0.54) {
    return { isEmpty: false, isGarbled: true, reason: 'Symbol-heavy unreadable text detected' };
  }

  // Excessive stray single-letter fragments (broken kerning / glyph splitting)
  if (words.length >= 15) {
    const straySingle = words.filter((w) => {
      const stripped = w.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '');
      return stripped.length === 1 && !/^[aAiI0-9]$/.test(stripped);
    }).length;
    if (straySingle / words.length > 0.22) {
      return { isEmpty: false, isGarbled: true, reason: 'Fragmented character spacing detected' };
    }
  }

  // Vowel ratio sanity for predominantly ASCII/English text
  if (asciiLetters >= 45 && asciiLetters / unicodeLetters > 0.85) {
    const vowels = (rawText.match(/[aeiouAEIOU]/g) || []).length;
    const vowelRatio = vowels / asciiLetters;
    if (vowelRatio < 0.22 || vowelRatio > 0.65) {
      return { isEmpty: false, isGarbled: true, reason: 'Abnormal letter distribution detected' };
    }
  }

  // Random alternating case inside words (another broken-encoding artifact)
  const longAlphaWords = words
    .map((w) => w.replace(/[^a-zA-Z]/g, ''))
    .filter((w) => w.length >= 4);
  if (longAlphaWords.length >= 10) {
    const scrambledCase = longAlphaWords.filter((w) => /[a-z][A-Z][a-z]/.test(w)).length;
    if (scrambledCase / longAlphaWords.length > 0.2) {
      return { isEmpty: false, isGarbled: true, reason: 'Scrambled character casing detected' };
    }
  }

  // Common English word check to catch Caesar-shifted ToUnicode maps (e.g. "Khoor zruog")
  const alphaWordsLower = words
    .map((w) => w.toLowerCase().replace(/[^a-z]/g, ''))
    .filter((w) => w.length >= 2);
  if (asciiLetters / unicodeLetters > 0.85 && alphaWordsLower.length >= 22) {
    const commonHits = alphaWordsLower.filter((w) => COMMON_ENGLISH_WORDS.has(w)).length;
    if (commonHits / alphaWordsLower.length < 0.06) {
      return { isEmpty: false, isGarbled: true, reason: 'Encoded font text did not decode cleanly' };
    }
  }

  return { isEmpty: false, isGarbled: false, reason: '' };
}

function splitLongChunk(chunk: string): string[] {
  const trimmed = chunk.trim();
  if (trimmed.length <= MAX_SENTENCE_CHARS) {
    return trimmed ? [trimmed] : [];
  }

  const clauses = trimmed.split(/(?<=[,;:])\s+/);
  const parts: string[] = [];
  let buffer = '';

  for (const clause of clauses) {
    const candidate = buffer ? `${buffer} ${clause}` : clause;
    if (candidate.length <= MAX_SENTENCE_CHARS) {
      buffer = candidate;
    } else {
      if (buffer) parts.push(buffer);
      if (clause.length <= MAX_SENTENCE_CHARS) {
        buffer = clause;
      } else {
        const words = clause.split(/\s+/);
        let wordBuf = '';
        for (const w of words) {
          const next = wordBuf ? `${wordBuf} ${w}` : w;
          if (next.length <= MAX_SENTENCE_CHARS) {
            wordBuf = next;
          } else {
            if (wordBuf) parts.push(wordBuf);
            wordBuf = w.slice(0, MAX_SENTENCE_CHARS);
          }
        }
        buffer = wordBuf;
      }
    }
  }
  if (buffer) parts.push(buffer);
  return parts;
}

function splitIntoPracticeSentences(pageText: string): string[] {
  const paragraphs = pageText.split(/\n{2,}/);
  const result: string[] = [];

  for (const para of paragraphs) {
    const cleaned = cleanDisplayText(para);
    if (!cleaned) continue;

    // Split on sentence boundaries while avoiding common abbreviations
    const rawSegments = cleaned.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
    for (const segment of rawSegments) {
      const subParts = splitLongChunk(segment);
      for (const part of subParts) {
        const normalized = part.trim();
        const letterCount = (normalized.match(/\p{L}/gu) || []).length;
        if (letterCount < 6 || countWords(normalized) < 2) {
          continue;
        }
        result.push(normalized);
      }
    }
  }

  return result;
}

async function renderPageToJpegBase64(page: PDFPageProxy): Promise<string> {
  const baseViewport = page.getViewport({ scale: 1 });
  const maxSide = Math.max(baseViewport.width, baseViewport.height, 1);
  const scale = Math.min(2.6, Math.max(1.2, MAX_RENDER_DIMENSION / maxSide));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not prepare canvas for visual PDF reading.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvas,
    viewport,
    background: '#FFFFFF',
  }).promise;

  const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  canvas.width = 0;
  canvas.height = 0;

  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

async function extractPageSentencesVisually(page: PDFPageProxy): Promise<string[]> {
  const base64 = await renderPageToJpegBase64(page);

  const response = await fetch('/api/extract-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: base64,
      mimeType: 'image/jpeg',
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    sentences?: string[];
    error?: string;
  };

  if (!response.ok) {
    const fallback =
      response.status === 404
        ? 'The visual PDF reader endpoint (/api/extract-image) is unavailable on this deployment.'
        : response.status === 504 || response.status === 502
        ? 'Reading this PDF page visually timed out. Please try again with a smaller excerpt.'
        : response.status === 413
        ? 'This PDF page was too large to process visually.'
        : `Could not visually read this PDF page (status ${response.status}).`;
    throw new Error(data.error || fallback);
  }

  if (!Array.isArray(data.sentences)) return [];
  return data.sentences
    .filter((s): s is string => typeof s === 'string')
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter((s) => s.length >= 3);
}

export async function extractPdfDeck(
  file: File,
  options: ExtractPdfOptions = {}
): Promise<CustomPdfDeck> {
  const { forceVisual = false, onProgress } = options;

  const isPdfType =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdfType) {
    throw new Error('Please choose a valid PDF file (.pdf).');
  }

  if (file.size === 0) {
    throw new Error('That PDF file appears to be empty.');
  }

  if (file.size > MAX_PDF_SIZE_BYTES) {
    throw new Error('Please upload a PDF smaller than 25 MB.');
  }

  onProgress?.('Opening PDF document...');
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    useSystemFonts: true,
  });

  let pdfDoc;
  try {
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('password')) {
      throw new Error('This PDF is password-protected. Please remove the password and try again.');
    }
    throw new Error('Could not read that PDF file. Please verify it is not corrupted.');
  }

  const pageCount = pdfDoc.numPages;
  const pagesToRead = Math.min(pageCount, forceVisual ? MAX_VISUAL_PAGES : MAX_EXTRACTED_PAGES);
  const sentences: PracticeSentence[] = [];
  const baseStamp = Date.now();
  const cleanFileName = file.name.trim().slice(0, 80) || 'custom.pdf';

  let textPagesUsed = 0;
  let visualPagesUsed = 0;
  let visualErrors = 0;
  let lastVisualError: string | null = null;
  let visualLimitReached = false;

  const appendSentences = (items: string[], pageNum: number) => {
    for (const text of items) {
      if (sentences.length >= MAX_EXTRACTED_SENTENCES) break;
      const wc = countWords(text);
      sentences.push({
        id: `pdf-${baseStamp}-${sentences.length + 1}`,
        text,
        category: 'Everyday Speech',
        difficulty: getDifficultyFromWords(wc),
        focusNote: `From ${cleanFileName}, page ${pageNum}. Read calmly at a natural pace and press Stop & Check when done.`,
        focusWords: [],
        isCustom: true,
        sourceLabel: cleanFileName,
        sourcePage: pageNum,
        sourceType: 'pdf',
      });
    }
  };

  try {
    for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
      if (sentences.length >= MAX_EXTRACTED_SENTENCES) break;

      const page = await pdfDoc.getPage(pageNum);
      let needsVisual = forceVisual;
      let extractedText = '';

      if (!forceVisual) {
        onProgress?.(
          pageCount > 1
            ? `Reading page ${pageNum} of ${pagesToRead}...`
            : 'Extracting text from your PDF...'
        );
        const textContent = await page.getTextContent();
        extractedText = reconstructPageText(textContent.items);
        const quality = assessPageTextQuality(extractedText);

        if (quality.isEmpty || quality.isGarbled) {
          needsVisual = true;
        } else {
          const pageSentences = splitIntoPracticeSentences(extractedText);
          if (pageSentences.length > 0) {
            appendSentences(pageSentences, pageNum);
            textPagesUsed += 1;
          } else {
            needsVisual = true;
          }
        }
      }

      if (needsVisual) {
        if (visualPagesUsed >= MAX_VISUAL_PAGES) {
          visualLimitReached = true;
          continue;
        }

        onProgress?.(
          forceVisual
            ? `Reading page ${pageNum} of ${pagesToRead} visually...`
            : `Detected scanned or custom font on page ${pageNum} — reading visually...`
        );

        try {
          const visualSentences = await extractPageSentencesVisually(page);
          if (visualSentences.length > 0) {
            appendSentences(visualSentences, pageNum);
            visualPagesUsed += 1;
          } else if (!forceVisual && extractedText.trim()) {
            // Only keep fallback if it isn't flagged as garbled
            const fallbackQuality = assessPageTextQuality(extractedText);
            if (!fallbackQuality.isGarbled) {
              const fallbackSentences = splitIntoPracticeSentences(extractedText);
              if (fallbackSentences.length > 0) {
                appendSentences(fallbackSentences, pageNum);
                textPagesUsed += 1;
              }
            }
          }
        } catch (err) {
          visualErrors += 1;
          lastVisualError =
            err instanceof Error ? err.message : 'Visual page reading failed.';
          if (forceVisual && visualPagesUsed === 0) {
            throw new Error(lastVisualError);
          }
        }
      }

      page.cleanup();
    }
  } finally {
    void loadingTask.destroy().catch(() => undefined);
  }

  if (sentences.length === 0) {
    if (visualErrors > 0 && lastVisualError) {
      throw new Error(lastVisualError);
    }
    if (visualLimitReached) {
      throw new Error(
        `No clean text was found in the first ${MAX_VISUAL_PAGES} visually read pages. Try uploading a smaller excerpt.`
      );
    }
    throw new Error(
      'No readable text was found in this PDF. Try a clearer PDF or upload a screenshot in Upload Image.'
    );
  }

  const extractionMode: 'text' | 'visual' | 'hybrid' =
    visualPagesUsed > 0 && textPagesUsed > 0
      ? 'hybrid'
      : visualPagesUsed > 0
      ? 'visual'
      : 'text';

  return {
    fileName: cleanFileName,
    pageCount,
    sentences,
    sourceType: 'pdf',
    extractionMode,
  };
}
