import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Shared Gemini client for multimodal pronunciation evaluation
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for Gemini 3.8 TTS audio output
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Small in-memory cache for generated reference audio clips
const ttsCache = new Map<string, { audioBase64: string; mimeType: string }>();
const MAX_TTS_CACHE_SIZE = 120;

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
        'Your Gemini API key could not be verified. Please check your key in the Settings > Secrets panel and try again.',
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

const app = express();
app.use(express.json({ limit: '15mb' }));

app.post('/api/analyze', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.',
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
      res.status(400).json({ error: `Unsupported audio format (${cleanMime}).` });
      return;
    }

    // Reject trivially huge payloads (> ~10MB base64)
    if (audioBase64.length > 10_500_000) {
      res.status(400).json({ error: 'Recording is too long. Please keep your attempt under 25 seconds.' });
      return;
    }

    const cleanedSentence = targetSentence.trim();

    // Step 1: Fast verbatim audio transcription so skipped/mispronounced words cannot be guessed from the target sentence
    const transcribeInteraction = await audioAi.interactions.create({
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
    });

    const rawTranscript = transcribeInteraction.output_text?.trim() ?? '';
    const isSilent = !rawTranscript || rawTranscript === '__SILENT__' || rawTranscript.includes('__SILENT__');

    if (isSilent) {
      const targetWords = cleanedSentence
        .split(/\s+/)
        .map((w) => w.replace(/^[^a-zA-Z0-9']+|[^a-zA-Z0-9']+$/g, ''))
        .filter(Boolean);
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

    // Step 2: Fast word-by-word comparison & coaching tips
    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      store: false,
      system_instruction: [
        'You are a warm, accurate English pronunciation coach helping students improve their spoken clarity.',
        'Compare EVERY word in the target sentence in exact original order against the verbatim transcript of what the student actually said.',
        'Ignore punctuation, capitalization, and British/American spelling variants (e.g. dialogue/dialog, colour/color) — mark those as "correct".',
        'Mark a word as "correct" when it matches cleanly; set heardAs, simpleTip, phoneticCue, and focusArea to empty strings "".',
        'Mark a word as "needs_work" when the transcript shows a close substitution, wrong ending, or misheard word (e.g. "tree" for "three", "light" for "right"). Explain how it sounded in heardAs and give a concrete mouth-position tip under 18 words.',
        'Mark a word as "missed" if it was skipped completely or replaced by an unrelated word. Give a brief, encouraging reminder tip.',
        'Set heardSentence strictly to the verbatim transcript provided.',
        'Calculate accuracyPercent honestly as the integer percentage of target words marked "correct".',
        'Set overallStatus to "clear" if accuracyPercent >= 90 and no missed words, "almost" if accuracyPercent >= 65, otherwise "needs_practice".',
      ].join(' '),
      generation_config: {
        thinking_level: 'low',
      },
      input: `Target sentence:\n"${cleanedSentence}"\n\nVerbatim transcript of what the student actually said:\n"${rawTranscript}"\n\nEvaluate word by word and respond with the structured JSON.`,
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
    res.json(parsed);
  } catch (err) {
    console.error('Error in /api/analyze:', err);
    const { status, message } = getFriendlyApiError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/tts', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.',
      });
      return;
    }

    const { text, slow } = req.body ?? {};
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
      res.json(cached);
      return;
    }

    const style = isSlow
      ? 'Slow, very clear, gentle teacher pronunciation enunciating every syllable carefully'
      : 'Warm, natural, clear English teacher voice';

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
      res.status(502).json({
        error: 'Could not generate reference audio right now. Please try again.',
      });
      return;
    }

    const payload = {
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
    };

    if (ttsCache.size >= MAX_TTS_CACHE_SIZE) {
      const oldestKey = ttsCache.keys().next().value;
      if (oldestKey) ttsCache.delete(oldestKey);
    }
    ttsCache.set(cacheKey, payload);

    res.json(payload);
  } catch (err) {
    console.error('Error in /api/tts:', err);
    const { status, message } = getFriendlyApiError(err);
    res.status(status).json({ error: message });
  }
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

app.post('/api/extract-image', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.',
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

    const interaction = await ai.interactions.create({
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
    });

    const rawText = interaction.output_text?.trim() ?? '';
    const { sentences, note } = parseExtractedLines(rawText);

    res.json({ sentences, note });
  } catch (err) {
    console.error('Error in /api/extract-image:', err);
    const { status, message } = getFriendlyApiError(err);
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
