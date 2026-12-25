import { GoogleGenAI } from '@google/genai';

interface VercelLikeRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
  body?: unknown;
  on?: (event: string, listener: (chunk: Buffer | string) => void) => void;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ttsCache = new Map<string, { audioBase64: string; mimeType: string }>();
const inFlightTts = new Map<string, Promise<{ audioBase64: string; mimeType: string }>>();
const MAX_TTS_CACHE_SIZE = 120;
const EDGE_CACHE_CONTROL = 'public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400';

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
        ? 'Daily speech quota has been reached for this app. Please try again after the quota resets or ask your instructor to enable billing on the API key.'
        : 'The speech service is temporarily busy. Please wait a few seconds and try again.',
    };
  }

  if (statusCandidate === 400 || message.includes('INVALID_ARGUMENT')) {
    return {
      status: 400,
      message: 'We could not generate reference audio for that text.',
    };
  }

  return {
    status: 500,
    message: 'Could not generate reference audio right now. Please try again.',
  };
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

function readQueryParam(req: VercelLikeRequest, key: string): string | undefined {
  if (req.query && key in req.query) {
    const val = req.query[key];
    return Array.isArray(val) ? val[0] : val;
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      return parsed.searchParams.get(key) ?? undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export default async function handler(req: VercelLikeRequest, res: VercelLikeResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({ error: 'Method not allowed. Use GET or POST.' });
    return;
  }

  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY is not configured in your hosting environment variables.',
      });
      return;
    }

    let text: unknown;
    let slow: unknown;

    if (req.method === 'GET') {
      text = readQueryParam(req, 'text');
      const slowParam = readQueryParam(req, 'slow');
      slow = slowParam === '1' || slowParam === 'true';
    } else {
      const body = await readJsonBody(req);
      text = body.text;
      slow = body.slow;
    }

    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Text is required to generate pronunciation audio.' });
      return;
    }

    const cleanText = text.trim();
    if (cleanText.length > 350) {
      res.status(400).json({ error: 'Please keep spoken text under 350 characters.' });
      return;
    }

    const isSlow = Boolean(slow);
    const cacheKey = `${isSlow ? 'slow' : 'normal'}::${cleanText.toLowerCase()}`;
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', EDGE_CACHE_CONTROL);
      res.status(200).json(cached);
      return;
    }

    let pending = inFlightTts.get(cacheKey);
    if (!pending) {
      const style = isSlow
        ? 'Slow, very clear, gentle teacher pronunciation enunciating every syllable carefully'
        : 'Warm, natural, clear English teacher voice';

      pending = withRateLimitRetry(async () => {
        const interaction = await audioAi.interactions.create({
          model: 'gemini-3.8-flash-lite-tts',
          input: [
            {
              type: 'text',
              text: cleanText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                language: 'en-US',
                voice: 'Kore',
              },
            ],
          },
          store: false,
        });

        const audio = interaction.output_audio;
        if (!audio?.data) {
          throw new Error('EMPTY_TTS_AUDIO');
        }
        return {
          audioBase64: audio.data,
          mimeType: audio.mime_type || 'audio/wav',
        };
      });

      inFlightTts.set(cacheKey, pending);
    }

    let payload: { audioBase64: string; mimeType: string };
    try {
      payload = await pending;
    } finally {
      inFlightTts.delete(cacheKey);
    }

    if (ttsCache.size >= MAX_TTS_CACHE_SIZE) {
      const oldestKey = ttsCache.keys().next().value;
      if (oldestKey) ttsCache.delete(oldestKey);
    }
    ttsCache.set(cacheKey, payload);

    res.setHeader('Cache-Control', EDGE_CACHE_CONTROL);
    res.status(200).json(payload);
  } catch (err) {
    if (err instanceof Error && err.message === 'EMPTY_TTS_AUDIO') {
      res.status(502).json({
        error: 'Could not generate reference audio right now. Please try again.',
      });
      return;
    }
    console.error('Error in /api/tts:', err);
    const { status, message } = getFriendlyApiError(err);
    res.setHeader('Cache-Control', 'no-store');
    res.status(status).json({ error: message });
  }
}
