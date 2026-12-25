import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const DEEPSEEK_API_BASE = 'https://api.deepseek.com';

// Small in-memory cache & in-flight deduplication for generated reference audio clips
const ttsCache = new Map<string, { audioBase64: string; mimeType: string }>();
const inFlightTts = new Map<string, Promise<{ audioBase64: string; mimeType: string }>>();
const MAX_TTS_CACHE_SIZE = 120;
const EDGE_CACHE_CONTROL = 'public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400';

const ALLOWED_AUDIO_MIMES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/ogg']);

function normalizeMimeType(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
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

function makeHttpError(message: string, status: number): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

const US_UK_EQUIVALENTS: Record<string, string> = {
  colour: 'color',
  colours: 'colors',
  favourite: 'favorite',
  favourites: 'favorites',
  honour: 'honor',
  behaviour: 'behavior',
  neighbour: 'neighbor',
  neighbours: 'neighbors',
  dialogue: 'dialog',
  catalogue: 'catalog',
  centre: 'center',
  theatre: 'theater',
  metre: 'meter',
  practise: 'practice',
  analyse: 'analyze',
  realise: 'realize',
  organise: 'organize',
  recognise: 'recognize',
  programme: 'program',
  travelling: 'traveling',
  travelled: 'traveled',
  cancelled: 'canceled',
  learnt: 'learned',
  grey: 'gray',
};

function normalizeWordForCompare(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9']/g, '')
    .replace(/^'+|'+$/g, '');
  return US_UK_EQUIVALENTS[cleaned] ?? cleaned;
}

function splitTargetWords(sentence: string): string[] {
  return sentence
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-zA-Z0-9']+|[^a-zA-Z0-9']+$/g, ''))
    .filter(Boolean);
}

function isExactWordMatch(targetWords: string[], transcript: string): boolean {
  const normTarget = targetWords.map(normalizeWordForCompare).filter(Boolean);
  const normSpoken = transcript.split(/\s+/).map(normalizeWordForCompare).filter(Boolean);
  if (normTarget.length === 0 || normTarget.length !== normSpoken.length) return false;
  return normTarget.every((word, idx) => word === normSpoken[idx]);
}

function getFriendlyApiError(
  err: unknown,
  fallbackMessage = 'Something went wrong while contacting the speech service. Please try again.'
): { status: number; message: string } {
  const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const statusCandidate =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  if (statusCandidate === 401 || statusCandidate === 403) {
    return {
      status: statusCandidate,
      message:
        'Your DeepSeek API key could not be verified. Please check DEEPSEEK_API_KEY in Settings > Secrets or your hosting environment variables.',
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
      message: 'The speech service is temporarily unavailable or timed out. Please try again shortly.',
    };
  }

  if (statusCandidate === 400) {
    return {
      status: 400,
      message: 'The request could not be processed. Please check your input and try again.',
    };
  }

  return {
    status: 500,
    message: fallbackMessage,
  };
}

const COACH_SYSTEM_INSTRUCTION = [
  'You are a warm, accurate English pronunciation coach helping students improve their spoken clarity.',
  'Compare EVERY word in the target sentence in exact original order against the verbatim transcript of what the student actually said.',
  'Ignore punctuation, capitalization, and British/American spelling variants (e.g. dialogue/dialog, colour/color) — mark those as "correct".',
  'Mark a word as "correct" when it matches cleanly; set heardAs, simpleTip, phoneticCue, and focusArea to empty strings "".',
  'Mark a word as "needs_work" when the transcript shows a close substitution, wrong ending, or misheard word (e.g. "tree" for "three", "light" for "right"). Explain how it sounded in heardAs and give a concrete mouth-position tip under 18 words.',
  'Mark a word as "missed" if it was skipped completely or replaced by an unrelated word. Give a brief, encouraging reminder tip.',
  'Set heardSentence strictly to the verbatim transcript provided.',
  'Calculate accuracyPercent honestly as the integer percentage of target words marked "correct".',
  'Set overallStatus to "clear" if accuracyPercent >= 90 and no missed words, "almost" if accuracyPercent >= 65, otherwise "needs_practice".',
].join(' ');

const DEEPSEEK_JSON_SCHEMA_GUIDE = [
  'Respond with a single valid JSON object matching this exact schema (no markdown, no extra keys):',
  '{',
  '  "heardSentence": string (strictly the verbatim transcript provided),',
  '  "overallStatus": "clear" | "almost" | "needs_practice",',
  '  "encouragement": string (1 short warm sentence),',
  '  "accuracyPercent": integer 0 to 100,',
  '  "words": Array<{',
  '    "word": string (exact target word in original order),',
  '    "status": "correct" | "needs_work" | "missed",',
  '    "heardAs": string (empty string "" if correct),',
  '    "simpleTip": string (under 18 words; empty string "" if correct),',
  '    "phoneticCue": string (e.g. "THOHT · /θɔːt/"; empty string "" if correct),',
  '    "focusArea": string (2-3 word label; empty string "" if correct)',
  '  }>',
  '}',
].join('\n');

const VALID_OVERALL_STATUSES = new Set(['clear', 'almost', 'needs_practice']);
const VALID_WORD_STATUSES = new Set(['correct', 'needs_work', 'missed']);

function normalizeAnalysisPayload(value: unknown, rawTranscript: string): Record<string, unknown> | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  if (
    !Array.isArray(obj.words) ||
    obj.words.length === 0 ||
    typeof obj.accuracyPercent !== 'number' ||
    !Number.isFinite(obj.accuracyPercent) ||
    typeof obj.overallStatus !== 'string' ||
    !VALID_OVERALL_STATUSES.has(obj.overallStatus)
  ) {
    return null;
  }

  const words = obj.words.map((item) => {
    if (!item || typeof item !== 'object') return null;
    const w = item as Record<string, unknown>;
    if (typeof w.word !== 'string' || typeof w.status !== 'string' || !VALID_WORD_STATUSES.has(w.status)) {
      return null;
    }
    return {
      word: w.word,
      status: w.status,
      heardAs: typeof w.heardAs === 'string' ? w.heardAs : '',
      simpleTip: typeof w.simpleTip === 'string' ? w.simpleTip : '',
      phoneticCue: typeof w.phoneticCue === 'string' ? w.phoneticCue : '',
      focusArea: typeof w.focusArea === 'string' ? w.focusArea : '',
    };
  });

  if (words.some((w) => w === null)) return null;

  return {
    heardSentence: rawTranscript,
    overallStatus: obj.overallStatus,
    encouragement:
      typeof obj.encouragement === 'string' && obj.encouragement.trim()
        ? obj.encouragement.trim()
        : 'Good effort! Keep practicing for even clearer speech.',
    accuracyPercent: Math.max(0, Math.min(100, Math.round(obj.accuracyPercent))),
    words,
  };
}

async function transcribeWithDeepSeek(
  audioBase64: string,
  mimeType: string,
  apiKey: string
): Promise<string> {
  const audioBuffer = Buffer.from(audioBase64, 'base64');
  if (audioBuffer.byteLength === 0) {
    throw makeHttpError('Audio recording was empty.', 400);
  }
  if (audioBuffer.byteLength > 8 * 1024 * 1024) {
    throw makeHttpError('Audio recording exceeded the 8 MB limit.', 400);
  }

  const filename = mimeType === 'audio/ogg' ? 'recording.ogg' : 'recording.wav';

  const response = await withRateLimitRetry(async () => {
    const formData = new FormData();
    formData.append('file', new Blob([new Uint8Array(audioBuffer)], { type: mimeType }), filename);

    const res = await fetch(`${DEEPSEEK_API_BASE}/v1/tools/asr`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: formData,
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      throw makeHttpError(
        `DeepSeek ASR error (${res.status})${errorText ? `: ${errorText.slice(0, 200)}` : ''}`,
        res.status
      );
    }

    return res;
  });

  const data = (await response.json()) as { text?: unknown };
  return typeof data?.text === 'string' ? data.text.trim() : '';
}

async function evaluateWithDeepSeek(
  targetSentence: string,
  rawTranscript: string,
  apiKey: string
): Promise<Record<string, unknown>> {
  const response = await withRateLimitRetry(async () => {
    const res = await fetch(`${DEEPSEEK_API_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'deepseek-flash',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `${COACH_SYSTEM_INSTRUCTION}\n\n${DEEPSEEK_JSON_SCHEMA_GUIDE}`,
          },
          {
            role: 'user',
            content: `Target sentence:\n"${targetSentence}"\n\nVerbatim transcript of what the student actually said:\n"${rawTranscript}"\n\nEvaluate word by word and respond with the structured JSON.`,
          },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      throw makeHttpError(
        `DeepSeek API error (${res.status})${errorText ? `: ${errorText.slice(0, 200)}` : ''}`,
        res.status
      );
    }

    return res;
  });

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data?.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('DeepSeek returned an empty response.');
  }

  const normalized = normalizeAnalysisPayload(JSON.parse(content), rawTranscript);
  if (!normalized) {
    throw new Error('DeepSeek returned an invalid JSON evaluation payload.');
  }

  return normalized;
}

const app = express();
app.use(express.json({ limit: '15mb' }));

app.post('/api/analyze', async (req: Request, res: Response) => {
  try {
    const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
    if (!apiKey) {
      res.status(500).json({
        error: 'DEEPSEEK_API_KEY is not configured. Please add it in Settings > Secrets.',
      });
      return;
    }

    const { audioBase64, mimeType, targetSentence } = req.body ?? {};

    if (typeof targetSentence !== 'string' || !targetSentence.trim()) {
      res.status(400).json({ error: 'Please provide a target sentence to practice.' });
      return;
    }

    if (targetSentence.trim().length > 350) {
      res.status(400).json({ error: 'Please keep your sentence under 350 characters.' });
      return;
    }

    if (typeof audioBase64 !== 'string' || !audioBase64.trim()) {
      res.status(400).json({ error: 'No audio recording was received. Please try recording again.' });
      return;
    }

    const cleanMime = typeof mimeType === 'string' ? normalizeMimeType(mimeType) : 'audio/wav';
    if (!ALLOWED_AUDIO_MIMES.has(cleanMime)) {
      res.status(400).json({
        error: `Unsupported audio format (${cleanMime}). Please record WAV or Ogg Opus audio.`,
      });
      return;
    }

    if (audioBase64.length > 10_500_000) {
      res.status(400).json({ error: 'Recording is too long. Please keep your attempt under 25 seconds.' });
      return;
    }

    const cleanedSentence = targetSentence.trim();
    const targetWords = splitTargetWords(cleanedSentence);

    // Step 1: Verbatim speech-to-text via DeepSeek ASR
    const rawTranscript = await transcribeWithDeepSeek(audioBase64.trim(), cleanMime, apiKey);

    if (!rawTranscript) {
      res.json({
        heardSentence: 'No clear speech was heard.',
        overallStatus: 'needs_practice',
        encouragement: 'It sounded very quiet. Move closer to the microphone and try reading the sentence again.',
        accuracyPercent: 0,
        words: targetWords.map((word) => ({
          word,
          status: 'missed',
          heardAs: '',
          simpleTip: 'Speak slightly louder and closer to your microphone.',
          phoneticCue: '',
          focusArea: 'No audio heard',
        })),
      });
      return;
    }

    // Fast deterministic path: skip Step 2 when every target word matches the transcript
    if (isExactWordMatch(targetWords, rawTranscript)) {
      res.json({
        heardSentence: rawTranscript,
        overallStatus: 'clear',
        encouragement: 'Clear and accurate! Every word came through cleanly.',
        accuracyPercent: 100,
        words: targetWords.map((word) => ({
          word,
          status: 'correct',
          heardAs: '',
          simpleTip: '',
          phoneticCue: '',
          focusArea: '',
        })),
      });
      return;
    }

    // Step 2: Word-by-word comparison & coaching tips via DeepSeek
    const evaluation = await evaluateWithDeepSeek(cleanedSentence, rawTranscript, apiKey);
    res.json(evaluation);
  } catch (err) {
    console.error('Error in /api/analyze:', err);
    const { status, message } = getFriendlyApiError(
      err,
      'Something went wrong while analyzing your recording. Please try again.'
    );
    res.status(status).json({ error: message });
  }
});

async function handleTtsRequest(req: Request, res: Response) {
  try {
    const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
    if (!apiKey) {
      res.status(500).json({
        error: 'DEEPSEEK_API_KEY is not configured. Please add it in Settings > Secrets.',
      });
      return;
    }

    const rawText = req.method === 'GET' ? req.query.text : req.body?.text;

    if (typeof rawText !== 'string' || !rawText.trim()) {
      res.status(400).json({ error: 'Text is required to generate pronunciation audio.' });
      return;
    }

    const cleanText = rawText.trim();
    if (cleanText.length > 350) {
      res.status(400).json({ error: 'Please keep spoken text under 350 characters.' });
      return;
    }

    // Slow playback is applied on the client via playbackRate so normal & slow share one cached clip
    const cacheKey = cleanText.toLowerCase();
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', EDGE_CACHE_CONTROL);
      res.json(cached);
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
          audioBase64: Buffer.from(audioArrayBuffer).toString('base64'),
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
    res.json(payload);
  } catch (err) {
    if (err instanceof Error && err.message === 'EMPTY_TTS_AUDIO') {
      res.status(502).json({
        error: 'Could not generate reference audio right now. Please try again.',
      });
      return;
    }
    console.error('Error in /api/tts:', err);
    const { status, message } = getFriendlyApiError(
      err,
      'Could not generate reference audio right now. Please try again.'
    );
    res.setHeader('Cache-Control', 'no-store');
    res.status(status).json({ error: message });
  }
}

app.get('/api/tts', handleTtsRequest);
app.post('/api/tts', handleTtsRequest);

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

function normalizeImageMime(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'image/jpg') return 'image/jpeg';
  return base;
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

app.post('/api/extract-image', async (req: Request, res: Response) => {
  try {
    const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
    if (!apiKey) {
      res.status(500).json({
        error: 'DEEPSEEK_API_KEY is not configured. Please add it in Settings > Secrets.',
      });
      return;
    }

    const { imageBase64, mimeType } = req.body ?? {};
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

    const imageBuffer = Buffer.from(imageBase64.trim(), 'base64');
    const ext = MIME_TO_EXT[cleanMime] ?? 'jpg';

    const ocrRes = await withRateLimitRetry(async () => {
      // DeepSeek OCR accepts only `purpose` and `file` fields
      const formData = new FormData();
      formData.append('purpose', 'text_recognition');
      formData.append('file', new Blob([new Uint8Array(imageBuffer)], { type: cleanMime }), `upload.${ext}`);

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
    res.json({ sentences, note });
  } catch (err) {
    console.error('Error in /api/extract-image:', err);
    const { status, message } = getFriendlyApiError(
      err,
      'Something went wrong while reading text from your image. Please try again.'
    );
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (isProduction) {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Enlight Pronunciation Guide server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
