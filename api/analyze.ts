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

// Dedicated v1beta client for gemini-3.5-transcribe audio input
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp3',
  'audio/mpeg',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
]);

function normalizeMimeType(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/mpeg') return 'audio/mp3';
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
      message:
        'We could not process that audio clip. Please record a clear 1–15 second sentence and try again.',
    };
  }

  return {
    status: 500,
    message: 'Something went wrong while analyzing your recording. Please try again.',
  };
}

const analysisSchema = {
  type: 'object',
  properties: {
    heardSentence: {
      type: 'string',
      description: 'Literal transcription of what the student actually said in the audio.',
    },
    overallStatus: {
      type: 'string',
      enum: ['clear', 'almost', 'needs_practice'],
      description: 'Overall pronunciation clarity status.',
    },
    encouragement: {
      type: 'string',
      description: 'One short, warm, supportive sentence summarizing the attempt.',
    },
    accuracyPercent: {
      type: 'integer',
      description: 'Integer percentage 0 to 100 reflecting how many words were spoken clearly and accurately.',
    },
    words: {
      type: 'array',
      description: 'One entry per word in the target sentence, in exact original order.',
      items: {
        type: 'object',
        properties: {
          word: {
            type: 'string',
            description: 'The exact word from the target sentence (without trailing punctuation).',
          },
          status: {
            type: 'string',
            enum: ['correct', 'needs_work', 'missed'],
            description: 'correct if clearly pronounced, needs_work if mispronounced or unclear, missed if skipped.',
          },
          heardAs: {
            type: 'string',
            description: 'Short plain-text description of how it sounded if needs_work or missed; empty string if correct.',
          },
          simpleTip: {
            type: 'string',
            description: 'One simple, concrete, student-friendly tip (under 18 words) explaining how to say the word right; empty string if correct.',
          },
          phoneticCue: {
            type: 'string',
            description: 'Simple syllable pronunciation guide like "THOHT · /θɔːt/" if needs_work or missed; empty string if correct.',
          },
          focusArea: {
            type: 'string',
            description: 'Short 2-3 word label like "TH sound", "Silent letter", "Word stress", "Vowel length", "Final consonant", or "Missed word"; empty string if correct.',
          },
        },
        required: ['word', 'status', 'heardAs', 'simpleTip', 'phoneticCue', 'focusArea'],
      },
    },
  },
  required: ['heardSentence', 'overallStatus', 'encouragement', 'accuracyPercent', 'words'],
};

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

async function evaluateWithDeepSeek(
  targetSentence: string,
  rawTranscript: string,
  apiKey: string
): Promise<Record<string, unknown>> {
  const response = await withRateLimitRetry(async () => {
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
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
      signal: AbortSignal.timeout(20_000),
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      const err = new Error(
        `DeepSeek API error (${res.status})${errorText ? `: ${errorText.slice(0, 200)}` : ''}`
      ) as Error & { status?: number };
      err.status = res.status;
      throw err;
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
      res.status(400).json({ error: `Unsupported audio format (${cleanMime}).` });
      return;
    }

    if (audioBase64.length > 10_500_000) {
      res.status(400).json({ error: 'Recording is too long. Please keep your attempt under 25 seconds.' });
      return;
    }

    const cleanedSentence = targetSentence.trim();

    // Step 1: Fast verbatim audio transcription so skipped/mispronounced words cannot be guessed from the target sentence
    const transcribeInteraction = await withRateLimitRetry(() =>
      audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        store: false,
        input: [
          {
            type: 'audio',
            mime_type: cleanMime,
            data: audioBase64.trim(),
          },
          {
            type: 'text',
            text: 'Transcribe this English speech verbatim. Do not fix mistakes or add words. If the audio is silent or only background noise, output exactly: __SILENT__',
          },
        ],
      })
    );

    const rawTranscript = transcribeInteraction.output_text?.trim() ?? '';
    const isSilent = !rawTranscript || rawTranscript === '__SILENT__' || rawTranscript.includes('__SILENT__');
    const targetWords = splitTargetWords(cleanedSentence);

    if (isSilent) {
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

    // Fast deterministic path: when every target word matches the verbatim transcript, avoid a second Gemini call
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

    // Step 2: Fast word-by-word comparison & coaching tips (DeepSeek when configured, with Gemini fallback)
    const deepSeekKey = process.env.DEEPSEEK_API_KEY?.trim();
    if (deepSeekKey) {
      try {
        const deepSeekResult = await evaluateWithDeepSeek(cleanedSentence, rawTranscript, deepSeekKey);
        res.status(200).json(deepSeekResult);
        return;
      } catch (deepSeekErr) {
        const errMsg = deepSeekErr instanceof Error ? deepSeekErr.message : String(deepSeekErr);
        console.error('DeepSeek coaching step failed, falling back to Gemini:', errMsg);
      }
    }

    const interaction = await withRateLimitRetry(() =>
      ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        store: false,
        system_instruction: COACH_SYSTEM_INSTRUCTION,
        generation_config: {
          thinking_level: 'low',
        },
        input: `Target sentence:\n"${cleanedSentence}"\n\nVerbatim transcript of what the student actually said:\n"${rawTranscript}"\n\nEvaluate word by word and respond with the structured JSON.`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: analysisSchema,
        },
      })
    );

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({
        error: 'The pronunciation coach did not return a result. Please try recording again.',
      });
      return;
    }

    const parsed = JSON.parse(rawText);
    res.status(200).json(parsed);
  } catch (err) {
    console.error('Error in /api/analyze:', err);
    const { status, message } = getFriendlyApiError(err);
    res.status(status).json({ error: message });
  }
}
