import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { CustomPdfDeck, Difficulty, PracticeSentence } from '../types';
import { countWords } from '../data/sentences';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const MAX_PDF_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_EXTRACTED_PAGES = 60;
const MAX_EXTRACTED_SENTENCES = 250;
const MAX_SENTENCE_CHARS = 260;

interface TextItemLike {
  str?: string;
  hasEOL?: boolean;
}

function getDifficultyFromWords(words: number): Difficulty {
  if (words > 14) return 'Challenge';
  if (words > 8) return 'Moderate';
  return 'Easy';
}

function cleanPageText(raw: string): string {
  return raw
    // Repair words hyphenated across line breaks
    .replace(/([a-zA-Z])-\s*\n\s*([a-zA-Z])/g, '$1$2')
    // Replace remaining line breaks with spaces
    .replace(/\r?\n+/g, ' ')
    // Collapse multiple spaces / tabs
    .replace(/[ \t\u00A0]+/g, ' ')
    .trim();
}

function splitLongChunk(chunk: string): string[] {
  const trimmed = chunk.trim();
  if (trimmed.length <= MAX_SENTENCE_CHARS) {
    return trimmed ? [trimmed] : [];
  }

  // Try splitting on clause punctuation first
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
        // Fallback word boundary wrap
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
  const cleaned = cleanPageText(pageText);
  if (!cleaned) return [];

  // Split on sentence boundaries while avoiding common abbreviations
  const rawSegments = cleaned.split(/(?<=[.!?])\s+(?=[A-Z0-9"“‘'(])/);
  const result: string[] = [];

  for (const segment of rawSegments) {
    const subParts = splitLongChunk(segment);
    for (const part of subParts) {
      const normalized = part.trim();
      const alphaCount = (normalized.match(/[a-zA-Z]/g) || []).length;
      // Skip tiny headers, lone numbers, or symbols
      if (alphaCount < 6 || countWords(normalized) < 2) {
        continue;
      }
      result.push(normalized);
    }
  }

  return result;
}

export async function extractPdfDeck(file: File): Promise<CustomPdfDeck> {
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

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });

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
  const pagesToRead = Math.min(pageCount, MAX_EXTRACTED_PAGES);
  const sentences: PracticeSentence[] = [];
  const baseStamp = Date.now();
  const cleanFileName = file.name.trim().slice(0, 80) || 'custom.pdf';

  for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
    if (sentences.length >= MAX_EXTRACTED_SENTENCES) break;

    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();

    const joined = (textContent.items as TextItemLike[])
      .map((item) => {
        const text = typeof item.str === 'string' ? item.str : '';
        return item.hasEOL ? `${text}\n` : `${text} `;
      })
      .join('');

    const pageSentences = splitIntoPracticeSentences(joined);
    for (const text of pageSentences) {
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
      });
    }
  }

  void loadingTask.destroy().catch(() => undefined);

  if (sentences.length === 0) {
    throw new Error(
      'No readable text was found in this PDF. It may be a scanned image PDF — try copying a sentence into Write Sentence instead.'
    );
  }

  return {
    fileName: cleanFileName,
    pageCount,
    sentences,
  };
}
