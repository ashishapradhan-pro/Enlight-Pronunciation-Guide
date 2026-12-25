import type { CustomPdfDeck, Difficulty, PracticeSentence } from '../types';
import { countWords } from '../data/sentences';

export const MAX_IMAGE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB source photo
const MAX_DIMENSION = 1600;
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

async function compressImageToBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  const tempUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(tempUrl);
    const { naturalWidth, naturalHeight } = img;
    if (!naturalWidth || !naturalHeight) {
      throw new Error('Could not read dimensions from that image.');
    }

    const scale = Math.min(1, MAX_DIMENSION / Math.max(naturalWidth, naturalHeight));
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

    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const commaIdx = dataUrl.indexOf(',');
    return {
      base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
      mimeType: 'image/jpeg',
    };
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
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

  const { base64, mimeType } = await compressImageToBase64(file);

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

  if (!response.ok) {
    const fallback =
      response.status === 404
        ? 'The image reader endpoint (/api/extract-image) was not found on this deployment. Please redeploy with the updated API files.'
        : `Could not extract text from your image (status ${response.status}). Please try again.`;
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
