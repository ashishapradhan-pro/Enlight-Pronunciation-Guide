export interface RecordedAudio {
  base64: string;
  mimeType: string;
  blobUrl: string;
  durationSec: number;
}

export interface RecorderSession {
  stop: () => Promise<RecordedAudio>;
  cancel: () => void;
  getAnalyser: () => AnalyserNode | null;
}

const TARGET_SAMPLE_RATE = 16000;

function downsampleBuffer(
  buffer: Float32Array,
  inputSampleRate: number,
  outputSampleRate: number
): Float32Array {
  if (outputSampleRate === inputSampleRate) {
    return buffer;
  }
  const ratio = inputSampleRate / outputSampleRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const bytesPerSample = 2;
  const buffer = new ArrayBuffer(44 + samples.length * bytesPerSample);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * bytesPerSample, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true); // 16-bit
  writeString(36, 'data');
  view.setUint32(40, samples.length * bytesPerSample, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode audio recording.'));
    reader.readAsDataURL(blob);
  });
}

export async function startWavRecording(): Promise<RecorderSession> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Microphone recording is not supported in this browser.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioContext = new AudioCtx();
  if (audioContext.state === 'suspended') {
    await audioContext.resume();
  }

  const source = audioContext.createMediaStreamSource(stream);
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.78;

  const processor = audioContext.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let isActive = true;
  const startedAt = performance.now();

  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (!isActive) return;
    const channelData = event.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(channelData));
  };

  source.connect(analyser);
  source.connect(processor);
  processor.connect(audioContext.destination);

  const cleanup = () => {
    isActive = false;
    try {
      processor.disconnect();
      analyser.disconnect();
      source.disconnect();
    } catch {
      // Safe cleanup ignore
    }
    stream.getTracks().forEach((track) => track.stop());
    if (audioContext.state !== 'closed') {
      void audioContext.close().catch(() => undefined);
    }
  };

  return {
    getAnalyser: () => (isActive ? analyser : null),
    cancel: () => {
      cleanup();
    },
    stop: async () => {
      const durationSec = Math.max(0.1, (performance.now() - startedAt) / 1000);
      const inputSampleRate = audioContext.sampleRate;
      cleanup();

      const totalLength = chunks.reduce((sum, arr) => sum + arr.length, 0);
      const merged = new Float32Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }

      const downsampled = downsampleBuffer(merged, inputSampleRate, TARGET_SAMPLE_RATE);
      const wavBlob = encodeWav(downsampled, TARGET_SAMPLE_RATE);
      const base64 = await blobToBase64(wavBlob);
      const blobUrl = URL.createObjectURL(wavBlob);

      return {
        base64,
        mimeType: 'audio/wav',
        blobUrl,
        durationSec,
      };
    },
  };
}

// Client-side cache & in-flight deduplication for TTS audio URLs
const clientTtsCache = new Map<string, string>();
const inFlightClientTts = new Map<string, Promise<string>>();

export async function fetchReferenceAudioUrl(text: string, slow = false): Promise<string> {
  const cleanText = text.trim();
  const key = `${slow ? 'slow' : 'normal'}::${cleanText.toLowerCase()}`;
  const cached = clientTtsCache.get(key);
  if (cached) return cached;

  const existingPromise = inFlightClientTts.get(key);
  if (existingPromise) return existingPromise;

  const requestPromise = (async () => {
    const params = new URLSearchParams({
      text: cleanText,
      slow: slow ? '1' : '0',
    });

    const response = await fetch(`/api/tts?${params.toString()}`, {
      method: 'GET',
    });

    const data = (await response.json().catch(() => ({}))) as {
      audioBase64?: string;
      mimeType?: string;
      error?: string;
    };

    if (!response.ok || !data.audioBase64) {
      throw new Error(data.error || 'Could not load reference pronunciation.');
    }

    const dataUrl = `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
    clientTtsCache.set(key, dataUrl);
    return dataUrl;
  })();

  inFlightClientTts.set(key, requestPromise);
  try {
    return await requestPromise;
  } finally {
    inFlightClientTts.delete(key);
  }
}
