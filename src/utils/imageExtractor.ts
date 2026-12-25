import type { CustomPdfDeck, Difficulty, PracticeSentence } from '../types';
import { countWords } from '../data/sentences';

export const MAX_IMAGE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB source photo
const DEFAULT_MAX_DIMENSION = 1280;
const DEFAULT_JPEG_QUALITY = 0.8;
const RETRY_MAX_DIMENSION = 960;
const RETRY_JPEG_QUALITY = 0.7;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);

function getDifficultyFromWords(words: number): Difficulty {
  if (words > 14) return 'Challenge';
  if (words > 8) return 'Moderate';
  return 'Easy';
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode that image file. Please try another JPG or PNG.'));
    img.src = objectUrl;
  });
}

async function compressImageToBase64(
  file: File,
  maxDimension = DEFAULT_MAX_DIMENSION,
  quality = DEFAULT_JPEG_QUALITY
): Promise<{ base64: string; mimeType: string }> {
  const tempUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(tempUrl);
    const { naturalWidth, naturalHeight } = img;
    if (!naturalWidth || !naturalHeight) {
      throw new Error('Could not read dimensions from that image.');
    }

    const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight));
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not prepare image for text extraction.');
    }

    // White background so transparent PNG screenshots stay crisp as JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    return {
      base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
      mimeType: 'image/jpeg',
    };
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
}

async function requestImageExtraction(
  base64: string,
  mimeType: string
): Promise<{ ok: boolean; status: number; data: { sentences?: string[]; note?: string; error?: string } }> {
  const response = await fetch('/api/extract-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: base64,
      mimeType,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    sentences?: string[];
    note?: string;
    error?: string;
  };

  return { ok: response.ok, status: response.status, data };
}

export async function extractImageDeck(file: File): Promise<CustomPdfDeck> {
  const isImage =
    ALLOWED_TYPES.has(file.type.toLowerCase()) ||
    /\.(jpe?g|png|webp|gif)$/i.test(file.name);

  if (!isImage) {
    throw new Error('Please choose a valid image file (JPG, PNG, WebP, or GIF).');
  }

  if (file.size === 0) {
    throw new Error('That image file appears to be empty.');
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw new Error('Please choose an image smaller than 15 MB.');
  }

  const firstAttempt = await compressImageToBase64(file, DEFAULT_MAX_DIMENSION, DEFAULT_JPEG_QUALITY);
  let result = await requestImageExtraction(firstAttempt.base64, firstAttempt.mimeType);

  // If the host gateway timed out (502/504), retry once with a smaller, faster image
  if (!result.ok && (result.status === 502 || result.status === 504)) {
    const retryImg = await compressImageToBase64(file, RETRY_MAX_DIMENSION, RETRY_JPEG_QUALITY);
    result = await requestImageExtraction(retryImg.base64, retryImg.mimeType);
  }

  const { ok, status, data } = result;

  if (!ok) {
    const fallback =
      status === 404
        ? 'The image reader endpoint (/api/extract-image) was not found on this deployment. Please redeploy with the updated API files.'
        : status === 504 || status === 502
        ? 'Reading this image timed out. Please try a closer crop of just the text you want to read.'
        : status === 413
        ? 'That image was too large to upload. Please try a smaller or cropped photo.'
        : `Could not extract text from your image (status ${status}). Please try again.`;
    throw new Error(data.error || fallback);
  }

  const rawSentences = Array.isArray(data.sentences) ? data.sentences : [];
  if (rawSentences.length === 0) {
    throw new Error(
      data.note ||
        'No readable text was found in this image. Try a clearer, well-lit photo of printed text.'
    );
  }

  const cleanFileName = file.name.trim().slice(0, 80) || 'custom-image.jpg';
  const baseStamp = Date.now();
  const previewUrl = URL.createObjectURL(file);

  const sentences: PracticeSentence[] = rawSentences.map((text, idx) => {
    const cleaned = text.trim().replace(/\s+/g, ' ');
    const wc = countWords(cleaned);
    return {
      id: `img-${baseStamp}-${idx + 1}`,
      text: cleaned,
      category: 'Everyday Speech',
      difficulty: getDifficultyFromWords(wc),
      focusNote: `From ${cleanFileName}. Read calmly at a natural pace and press Stop & Check when done.`,
      focusWords: [],
      isCustom: true,
      sourceLabel: cleanFileName,
      sourceType: 'image',
    };
  });

  return {
    fileName: cleanFileName,
    pageCount: 1,
    sentences,
    sourceType: 'image',
    previewUrl,
  };
}
