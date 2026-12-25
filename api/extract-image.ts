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
        'The text-reading service is temporarily busy or out of quota. Please wait a moment and try again.',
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

const ocrSchema = {
  type: 'object',
  properties: {
    sentences: {
      type: 'array',
      description:
        'Ordered list of complete, clean English sentences or readable phrases extracted from the image for pronunciation practice. Maximum 120 items.',
      items: {
        type: 'string',
      },
    },
    note: {
      type: 'string',
      description: 'Short plain note if no clear text was found or if parts of the image were blurry; otherwise empty string.',
    },
  },
  required: ['sentences', 'note'],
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

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction: [
        'You transcribe visible text from images so students can read each sentence aloud for pronunciation practice.',
        'Read all clear, readable text in natural reading order (top to bottom, left to right).',
        'Fix awkward line breaks inside sentences so each item in "sentences" reads smoothly as one natural sentence or concise phrase.',
        'Keep each item under 240 characters; split very long paragraphs into natural sentences.',
        'Skip pure UI chrome, decorative watermarks, or lone page numbers.',
        'Never invent or guess words that are not visible in the image. If no readable text is present, return an empty sentences array and explain briefly in "note".',
      ].join(' '),
      generation_config: {
        thinking_level: 'low',
      },
      input: [
        {
          type: 'image',
          mime_type: cleanMime,
          data: imageBase64.trim(),
        },
        {
          type: 'text',
          text: 'Extract every readable sentence from this image in natural reading order for pronunciation practice and return the JSON.',
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: ocrSchema,
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({
        error: 'Could not extract text from this image. Please try again.',
      });
      return;
    }

    const parsed = JSON.parse(rawText) as { sentences?: unknown; note?: unknown };
    const sentences = Array.isArray(parsed.sentences)
      ? parsed.sentences
          .filter((s): s is string => typeof s === 'string')
          .map((s) => s.trim().replace(/\s+/g, ' '))
          .filter((s) => s.length >= 3)
          .slice(0, 120)
      : [];
    const note = typeof parsed.note === 'string' ? parsed.note.trim() : '';

    res.status(200).json({ sentences, note });
  } catch (err) {
    console.error('Error in /api/extract-image:', err);
    const { status, message } = getFriendlyApiError(err);
    res.status(status).json({ error: message });
  }
}
