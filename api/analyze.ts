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

const ALLOWED_AUDIO_MIMES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/ogg']);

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
      message: 'The speech service is temporarily unavailable or timed out. Please try again shortly.',
    };
  }

  if (statusCandidate === 400) {
    return {
      status: 400,
      message:
        'We could not process that audio clip. Please record a clear 1–15 second sentence and try again.',
    };
  }

  return {
    status: 500,
    message: 'Something went wrong while analyzing your recording. Please try again.',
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

function makeHttpError(message: string, status: number): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

async function transcribeWithDeepSeek(
  audioBase64: string,
  mimeType: string,
  apiKey: string
): Promise<string> {
  let audioBytes: Uint8Array<ArrayBuffer>;
  try {
    audioBytes = base64ToBytes(audioBase64);
  } catch {
    throw makeHttpError('Invalid base64 audio recording.', 400);
  }
  if (audioBytes.byteLength === 0) {
    throw makeHttpError('Audio recording was empty.', 400);
  }
  if (audioBytes.byteLength > 8 * 1024 * 1024) {
    throw makeHttpError('Audio recording exceeded the 8 MB limit.', 400);
  }

  const filename = mimeType === 'audio/ogg' ? 'recording.ogg' : 'recording.wav';

  const response = await withRateLimitRetry(async () => {
    const formData = new FormData();
    formData.append('file', new Blob([audioBytes], { type: mimeType }), filename);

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
    const { audioBase64, mimeType, targetSentence } = body;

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
      res.status(200).json({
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
      res.status(200).json({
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
    res.status(200).json(evaluation);
  } catch (err) {
    console.error('Error in /api/analyze:', err);
    const { status, message } = getFriendlyApiError(err);
    res.status(status).json({ error: message });
  }
}
