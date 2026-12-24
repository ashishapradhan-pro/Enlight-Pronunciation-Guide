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
      message:
        'The speech service is temporarily busy or out of quota. Please wait a moment and try again.',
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

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction: [
        'You are a warm, accurate English pronunciation coach helping students improve their spoken clarity.',
        'Listen closely to the actual audio sounds (consonants, vowels, silent letters, final endings, syllable stress, and omitted words). Do not rely only on guessing intended meaning.',
        'Be fair about natural regional accents: only mark a word as "needs_work" when a specific sound, stress pattern, silent letter, or ending genuinely affects clarity or accuracy.',
        'Mark a word as "missed" if the student skipped it completely or said a completely unrelated word.',
        'If the audio is silent, only background noise, or too quiet to hear, mark words as "missed", explain clearly in heardSentence and encouragement, and give a calm retry tip.',
        'Keep every simpleTip practical, concrete, and easy for a student to follow in one breath (maximum 18 words, focusing on tongue, lips, airflow, or stressed syllable). Avoid heavy linguistic jargon.',
        'Return exactly one item in "words" for every word in the target sentence, in exact original order.',
        'For words with status "correct", set heardAs, simpleTip, phoneticCue, and focusArea to empty strings "".',
        'Calculate accuracyPercent honestly as the percentage of words clearly pronounced.',
        'Set overallStatus to "clear" if accuracy >= 90 and no missed words, "almost" if accuracy >= 65, otherwise "needs_practice".',
      ].join(' '),
      generation_config: {
        thinking_level: 'low',
      },
      input: [
        {
          type: 'audio',
          mime_type: cleanMime,
          data: audioBase64.trim(),
        },
        {
          type: 'text',
          text: `Target sentence the student tried to read aloud:\n"${cleanedSentence}"\n\nAnalyze the student's actual pronunciation word by word and respond with the structured JSON.`,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: analysisSchema,
      },
    });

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
