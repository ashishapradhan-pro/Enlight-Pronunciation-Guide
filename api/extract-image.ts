import { GoogleGenAI } from '@google/genai';

interface VercelLikeRequest {
  method?: string;
  body?: unknown;
  on?: (event: string, listener: (chunk: Buffer | string) => void) => void;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function normalizeImageMime(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'image/jpg') return 'image/jpeg';
  return base;
}

function isDailyQuotaError(err: unknown): boolean {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return message.includes('per day') || message.includes('daily');
}

function isRetryableRateLimit(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  const statusCandidate =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  const isRateOrBusy =
    statusCandidate === 429 ||
    statusCandidate === 503 ||
    message.includes('RESOURCE_EXHAUSTED') ||
    message.includes('UNAVAILABLE');
  return isRateOrBusy && !isDailyQuotaError(err);
}

async function withRateLimitRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isRetryableRateLimit(err)) {
        throw err;
      }
      const delayMs = Math.min(2500, 650 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function getFriendlyApiError(err: unknown): { status: number; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  const statusCandidate =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') || statusCandidate === 403) {
    return {
      status: 403,
      message:
        'Your Gemini API key could not be verified. Please check GEMINI_API_KEY in your hosting environment variables.',
    };
  }

  if (message.includes('RESOURCE_EXHAUSTED') || statusCandidate === 429) {
    return {
      status: 429,
      message: isDailyQuotaError(err)
        ? 'Daily text-reading quota has been reached for this app. Please try again after the quota resets or ask your instructor to enable billing on the API key.'
        : 'The text-reading service is temporarily busy. Please wait a few seconds and try again.',
    };
  }

  if (statusCandidate === 400 || message.includes('INVALID_ARGUMENT')) {
    return {
      status: 400,
      message: 'We could not read that image. Please try a clearer JPG, PNG, or WebP photo.',
    };
  }

  return {
    status: 500,
    message: 'Something went wrong while reading text from your image. Please try again.',
  };
}

function parseExtractedLines(rawText: string): { sentences: string[]; note: string } {
  const cleaned = rawText
    .replace(/^```[\w-]*\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  if (!cleaned || cleaned === '__NO_TEXT__' || cleaned.includes('__NO_TEXT__')) {
    return {
      sentences: [],
      note: 'No readable text was found in this image. Try a clearer, well-lit photo of printed text.',
    };
  }

  const lines = cleaned
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[-*•]\s+/, '').trim().replace(/\s+/g, ' '))
    .filter((line) => line.length >= 3);

  const sentences: string[] = [];
  for (const line of lines) {
    if (sentences.length >= 120) break;
    if (line.length <= 260) {
      sentences.push(line);
      continue;
    }
    const parts = line.split(/(?<=[.!?])\s+/);
    let buffer = '';
    for (const part of parts) {
      const next = buffer ? `${buffer} ${part}` : part;
      if (next.length <= 260) {
        buffer = next;
      } else {
        if (buffer) sentences.push(buffer);
        buffer = part.slice(0, 260);
      }
      if (sentences.length >= 120) break;
    }
    if (buffer && sentences.length < 120) sentences.push(buffer);
  }

  return { sentences: sentences.slice(0, 120), note: '' };
}

async function readJsonBody(req: VercelLikeRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body) as Record<string, unknown>;
  }
  if (!req.on) return {};

  const raw = await new Promise<string>((resolve, reject) => {
    let data = '';
    req.on?.('data', (chunk) => {
      data += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    req.on?.('end', () => resolve(data));
    req.on?.('error', (err) => reject(err));
  });

  if (!raw.trim()) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY is not configured in your hosting environment variables.',
      });
      return;
    }

    const body = await readJsonBody(req);
    const { imageBase64, mimeType } = body;

    if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
      res.status(400).json({ error: 'No image data was received. Please try uploading again.' });
      return;
    }

    const cleanMime = typeof mimeType === 'string' ? normalizeImageMime(mimeType) : 'image/jpeg';
    if (!ALLOWED_IMAGE_MIMES.has(cleanMime)) {
      res.status(400).json({ error: `Unsupported image format (${cleanMime}).` });
      return;
    }

    if (imageBase64.length > 6_000_000) {
      res.status(400).json({ error: 'That image is too large. Please choose a smaller photo.' });
      return;
    }

    const interaction = await withRateLimitRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        store: false,
        system_instruction: [
          'You transcribe visible text from images, screenshots, and rendered PDF document pages so students can read each sentence aloud for pronunciation practice.',
          'Read all clear, readable text in natural reading order (top to bottom; for multi-column pages, finish the left column before moving to the right column).',
          'Fix awkward line breaks and hyphenations inside sentences so each line reads smoothly as one natural sentence or concise phrase under 240 characters.',
          'Output ONLY the extracted lines of text, one sentence or phrase per line, with no numbering, bullets, markdown, or extra commentary.',
          'Skip only decorative watermarks or lone page numbers.',
          'Never invent words that are not visible. If there is no readable text at all, output exactly: __NO_TEXT__',
        ].join(' '),
        generation_config: {
          thinking_level: 'minimal',
        },
        input: [
          {
            type: 'image',
            mime_type: cleanMime,
            data: imageBase64.trim(),
          },
          {
            type: 'text',
            text: 'Extract every readable sentence or phrase from this image, one per line.',
          },
        ],
      })
    );

    const rawText = interaction.output_text?.trim() ?? '';
    const { sentences, note } = parseExtractedLines(rawText);

    res.status(200).json({ sentences, note });
  } catch (err) {
    console.error('Error in /api/extract-image:', err);
    const { status, message } = getFriendlyApiError(err);
    res.status(status).json({ error: message });
  }
}
