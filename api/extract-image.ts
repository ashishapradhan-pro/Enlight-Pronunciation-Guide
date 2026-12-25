interface VercelLikeRequest {
  method?: string;
  body?: unknown;
  on?: (event: string, listener: (chunk: Uint8Array | string) => void) => void;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

const DEEPSEEK_API_BASE = 'https://api.deepseek.com';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function getEnv(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[name];
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function normalizeImageMime(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'image/jpg') return 'image/jpeg';
  return base;
}

function isRetryableStatus(err: unknown): boolean {
  const statusCandidate =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  return statusCandidate === 429 || statusCandidate === 503;
}

async function withRateLimitRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isRetryableStatus(err)) {
        throw err;
      }
      const delayMs = Math.min(2500, 650 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function getFriendlyApiError(err: unknown): { status: number; message: string } {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const statusCandidate =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  if (statusCandidate === 401 || statusCandidate === 403) {
    return {
      status: statusCandidate,
      message:
        'Your DeepSeek API key could not be verified. Please check DEEPSEEK_API_KEY in your hosting environment variables.',
    };
  }

  if (statusCandidate === 402 || message.includes('insufficient balance')) {
    return {
      status: 402,
      message:
        'Your DeepSeek API account has insufficient balance. Please top up your DeepSeek balance and try again.',
    };
  }

  if (statusCandidate === 429) {
    return {
      status: 429,
      message: 'The text-reading service is temporarily busy. Please wait a few seconds and try again.',
    };
  }

  if (statusCandidate === 503 || statusCandidate === 504 || message.includes('timeout')) {
    return {
      status: statusCandidate === 504 ? 504 : 503,
      message: 'The text-reading service is temporarily unavailable or timed out. Please try again.',
    };
  }

  if (statusCandidate === 400) {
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

function makeHttpError(message: string, status: number): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

function parseExtractedLines(rawText: string): { sentences: string[]; note: string } {
  const cleaned = rawText
    .replace(/^```[\w-]*\s*/i, '')
    .replace(/```$/i, '')
    .replace(/(\w)-\r?\n(\w)/g, '$1$2')
    .trim();

  if (!cleaned) {
    return {
      sentences: [],
      note: 'No readable text was found in this image. Try a clearer, well-lit photo of printed text.',
    };
  }

  const lines = cleaned
    .split(/\r?\n+/)
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, '')
        .replace(/^[-*•]\s+/, '')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/__(.*?)__/g, '$1')
        .trim()
        .replace(/\s+/g, ' ')
    )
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

  if (sentences.length === 0) {
    return {
      sentences: [],
      note: 'No readable text was found in this image. Try a clearer, well-lit photo of printed text.',
    };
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

  const decoder = new TextDecoder('utf-8');
  const raw = await new Promise<string>((resolve, reject) => {
    let data = '';
    req.on?.('data', (chunk) => {
      data += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    });
    req.on?.('end', () => {
      data += decoder.decode();
      resolve(data);
    });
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
    const apiKey = getEnv('DEEPSEEK_API_KEY')?.trim();
    if (!apiKey) {
      res.status(500).json({
        error: 'DEEPSEEK_API_KEY is not configured in your hosting environment variables.',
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

    let imageBytes: Uint8Array<ArrayBuffer>;
    try {
      imageBytes = base64ToBytes(imageBase64.trim());
    } catch {
      res.status(400).json({ error: 'Invalid image data. Please try uploading again.' });
      return;
    }

    const ext = MIME_TO_EXT[cleanMime] ?? 'jpg';

    const ocrRes = await withRateLimitRetry(async () => {
      // DeepSeek OCR accepts only `purpose` and `file` fields
      const formData = new FormData();
      formData.append('purpose', 'text_recognition');
      formData.append('file', new Blob([imageBytes], { type: cleanMime }), `upload.${ext}`);

      const response = await fetch(`${DEEPSEEK_API_BASE}/v1/tools/ocr`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: formData,
        signal: AbortSignal.timeout(30_000),
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw makeHttpError(
          `DeepSeek OCR error (${response.status})${errorText ? `: ${errorText.slice(0, 200)}` : ''}`,
          response.status
        );
      }

      return response;
    });

    // DeepSeek OCR may send leading whitespace keep-alive newlines before the JSON body
    const rawBody = (await ocrRes.text()).trim();
    const parsed = JSON.parse(rawBody) as {
      pages?: Array<{ text?: unknown }>;
    };

    const pageTexts = Array.isArray(parsed?.pages)
      ? parsed.pages
          .map((page) => (typeof page?.text === 'string' ? page.text.trim() : ''))
          .filter(Boolean)
      : [];

    const { sentences, note } = parseExtractedLines(pageTexts.join('\n\n'));
    res.status(200).json({ sentences, note });
  } catch (err) {
    console.error('Error in /api/extract-image:', err);
    const { status, message } = getFriendlyApiError(err);
    res.status(status).json({ error: message });
  }
}
