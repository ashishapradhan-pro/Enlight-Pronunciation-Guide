import { useEffect, useRef } from 'react';

interface WaveformCanvasProps {
  mode: 'idle' | 'recording' | 'analyzing';
  getAnalyser: () => AnalyserNode | null;
}

const BAR_COUNT = 44;

export default function WaveformCanvas({ mode, getAnalyser }: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const smoothed = new Float32Array(BAR_COUNT);
    const freqBuffer = new Uint8Array(64);
    let phase = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetWidth = Math.max(1, Math.round(rect.width * dpr));
      const targetHeight = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = () => {
      resize();
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const midY = height / 2;

      ctx.clearRect(0, 0, width, height);

      const totalGap = (BAR_COUNT - 1) * 4;
      const barWidth = Math.max(2, (width - totalGap) / BAR_COUNT);
      const startX = (width - (BAR_COUNT * barWidth + totalGap)) / 2;

      if (mode === 'recording') {
        const analyser = getAnalyser();
        if (analyser) {
          analyser.getByteFrequencyData(freqBuffer);
        }
        phase += 0.09;

        for (let i = 0; i < BAR_COUNT; i++) {
          // Map center bars to richer vocal frequency range
          const distanceFromCenter = Math.abs(i - (BAR_COUNT - 1) / 2) / (BAR_COUNT / 2);
          const binIndex = Math.min(
            freqBuffer.length - 1,
            Math.floor((1 - distanceFromCenter * 0.65) * 24) + (i % 5)
          );
          const raw = analyser ? freqBuffer[binIndex] / 255 : 0;
          const envelope = 0.35 + 0.65 * (1 - distanceFromCenter * distanceFromCenter);
          const idleRipple = 0.08 + 0.04 * Math.sin(phase + i * 0.45);
          const target = Math.max(idleRipple, raw * envelope);
          smoothed[i] += (target - smoothed[i]) * 0.28;

          const barHeight = Math.max(4, smoothed[i] * (height - 8));
          const x = startX + i * (barWidth + 4);
          const y = midY - barHeight / 2;

          ctx.fillStyle = raw > 0.12 ? '#1D4ED8' : '#64748B';
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, 2);
          ctx.fill();
        }
      } else if (mode === 'analyzing') {
        phase += prefersReduced ? 0 : 0.12;
        for (let i = 0; i < BAR_COUNT; i++) {
          const wave = prefersReduced
            ? 0.22
            : 0.16 + 0.22 * (0.5 + 0.5 * Math.sin(phase + i * 0.32));
          const barHeight = Math.max(4, wave * (height - 10));
          const x = startX + i * (barWidth + 4);
          const y = midY - barHeight / 2;

          ctx.fillStyle = '#93C5FD';
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, 2);
          ctx.fill();
        }
      } else {
        for (let i = 0; i < BAR_COUNT; i++) {
          const distanceFromCenter = Math.abs(i - (BAR_COUNT - 1) / 2) / (BAR_COUNT / 2);
          const resting = 0.12 + 0.08 * (1 - distanceFromCenter * distanceFromCenter);
          const barHeight = Math.max(3, resting * (height - 14));
          const x = startX + i * (barWidth + 4);
          const y = midY - barHeight / 2;

          ctx.fillStyle = '#CBD5E1';
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, 2);
          ctx.fill();
        }
      }

      if (mode === 'recording' || (mode === 'analyzing' && !prefersReduced)) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    drawFrame();

    const handleResize = () => {
      if (mode !== 'recording' && mode !== 'analyzing') {
        drawFrame();
      }
    };
    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
    };
  }, [mode, getAnalyser]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-14 block"
      aria-label={
        mode === 'recording'
          ? 'Live microphone waveform'
          : mode === 'analyzing'
          ? 'Analyzing pronunciation waveform'
          : 'Idle audio level line'
      }
    />
  );
}
