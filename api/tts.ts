interface VercelLikeRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
  body?: unknown;
  on?: (event: string, listener: (chunk: Uint8Array | string) => void) => void;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

const DEEPSEEK_API_BASE = 'https://api.deepseek.com';

const ttsCache = new Map<string, { audioBase64: string; mimeType: string }>();
const inFlightTts = new Map<string, Promise<{ audioBase64: string; mimeType: string }>>();
const MAX_TTS_CACHE_SIZE = 120;
const EDGE_CACHE_CONTROL = 'public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400';

function getEnv(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[name];
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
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
      message: 'The speech service is temporarily busy. Please wait a few seconds and try again.',
    };
  }

  if (statusCandidate === 503 || statusCandidate === 504 || message.includes('timeout')) {
    return {
      status: statusCandidate === 504 ? 504 : 503,
      message: 'Reference audio service is temporarily unavailable. Please try again shortly.',
    };
  }

  if (statusCandidate === 400) {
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

function makeHttpError(message: string, status: number): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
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
    const apiKey = getEnv('DEEPSEEK_API_KEY')?.trim();
    if (!apiKey) {
      res.status(500).json({
        error: 'DEEPSEEK_API_KEY is not configured in your hosting environment variables.',
      });
      return;
    }

    let text: unknown;

    if (req.method === 'GET') {
      text = readQueryParam(req, 'text');
    } else {
      const body = await readJsonBody(req);
      text = body.text;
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

    // Slow playback is applied on the client via playbackRate so normal & slow share one cached clip
    const cacheKey = cleanText.toLowerCase();
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', EDGE_CACHE_CONTROL);
      res.status(200).json(cached);
      return;
    }

    let pending = inFlightTts.get(cacheKey);
    if (!pending) {
      pending = withRateLimitRetry(async () => {
        const ttsRes = await fetch(`${DEEPSEEK_API_BASE}/v1/tools/tts`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            text: cleanText,
            voice_id: 'stella',
            format: 'wav',
            filter_markdown: true,
          }),
          signal: AbortSignal.timeout(25_000),
        });

        if (!ttsRes.ok) {
          const errorText = await ttsRes.text().catch(() => '');
          throw makeHttpError(
            `DeepSeek TTS error (${ttsRes.status})${errorText ? `: ${errorText.slice(0, 200)}` : ''}`,
            ttsRes.status
          );
        }

        const audioArrayBuffer = await ttsRes.arrayBuffer();
        if (audioArrayBuffer.byteLength === 0) {
          throw new Error('EMPTY_TTS_AUDIO');
        }

        return {
          audioBase64: bytesToBase64(new Uint8Array(audioArrayBuffer)),
          mimeType: 'audio/wav',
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
