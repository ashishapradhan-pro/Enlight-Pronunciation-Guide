import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  Square,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import type { PracticeSentence, PronunciationAnalysis, WordFeedback } from '../types';
import { countWords } from '../data/sentences';
import { startWavRecording, type RecordedAudio, type RecorderSession } from '../utils/audio';
import WaveformCanvas from './WaveformCanvas';

interface PracticeStageProps {
  sentence: PracticeSentence;
  sentenceIndex: number;
  totalSentences: number;
  customEditorOpen: boolean;
  onCloseCustomEditor: () => void;
  onSubmitCustomSentence: (text: string) => void;
  onPrevSentence: () => void;
  onNextSentence: () => void;
  onAnalysisComplete: (sentence: PracticeSentence, analysis: PronunciationAnalysis) => void;
  onPlayReference: (text: string, slow: boolean, keyId: string) => Promise<void>;
  activeAudioKey: string | null;
  loadingAudioKey: string | null;
  audioError: string | null;
  onClearAudioError: () => void;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/gi, '');
}

const OVERALL_LABEL: Record<PronunciationAnalysis['overallStatus'], { label: string; className: string }> = {
  clear: { label: 'Clear speech', className: 'text-[#047857]' },
  almost: { label: 'Almost there', className: 'text-[#B45309]' },
  needs_practice: { label: 'Needs practice', className: 'text-[#BE123C]' },
};

export default function PracticeStage({
  sentence,
  sentenceIndex,
  totalSentences,
  customEditorOpen,
  onCloseCustomEditor,
  onSubmitCustomSentence,
  onPrevSentence,
  onNextSentence,
  onAnalysisComplete,
  onPlayReference,
  activeAudioKey,
  loadingAudioKey,
  audioError,
  onClearAudioError,
}: PracticeStageProps) {
  const [stageState, setStageState] = useState<'idle' | 'recording' | 'analyzing' | 'result'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [analysis, setAnalysis] = useState<PronunciationAnalysis | null>(null);
  const [recordedAudio, setRecordedAudio] = useState<RecordedAudio | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedWordIndex, setSelectedWordIndex] = useState<number | null>(null);
  const [isPlayingOwnVoice, setIsPlayingOwnVoice] = useState(false);
  const [customDraft, setCustomDraft] = useState('');

  const recorderRef = useRef<RecorderSession | null>(null);
  const timerRef = useRef<number | null>(null);
  const ownAudioRef = useRef<HTMLAudioElement | null>(null);
  const customInputRef = useRef<HTMLTextAreaElement | null>(null);
  const tipRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const prevBlobUrlRef = useRef<string | null>(null);

  // Clean up sentence-specific state when moving to a new sentence
  useEffect(() => {
    recorderRef.current?.cancel();
    recorderRef.current = null;
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (ownAudioRef.current) {
      ownAudioRef.current.pause();
      ownAudioRef.current = null;
    }
    setIsPlayingOwnVoice(false);
    setStageState('idle');
    setElapsedSec(0);
    setAnalysis(null);
    setRecordedAudio(null);
    setErrorMessage(null);
    setSelectedWordIndex(null);
  }, [sentence.id, sentence.text]);

  useEffect(() => {
    if (prevBlobUrlRef.current && prevBlobUrlRef.current !== recordedAudio?.blobUrl) {
      URL.revokeObjectURL(prevBlobUrlRef.current);
    }
    prevBlobUrlRef.current = recordedAudio?.blobUrl ?? null;
  }, [recordedAudio]);

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (ownAudioRef.current) ownAudioRef.current.pause();
      if (prevBlobUrlRef.current) URL.revokeObjectURL(prevBlobUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (customEditorOpen) {
      setCustomDraft('');
      window.setTimeout(() => customInputRef.current?.focus(), 40);
    }
  }, [customEditorOpen]);

  const stopOwnPlayback = () => {
    if (ownAudioRef.current) {
      ownAudioRef.current.pause();
      ownAudioRef.current.currentTime = 0;
      ownAudioRef.current = null;
    }
    setIsPlayingOwnVoice(false);
  };

  const handleStartRecording = async () => {
    setErrorMessage(null);
    onClearAudioError();
    stopOwnPlayback();
    setSelectedWordIndex(null);

    try {
      const session = await startWavRecording();
      recorderRef.current = session;
      setStageState('recording');
      setElapsedSec(0);

      const startedAt = Date.now();
      timerRef.current = window.setInterval(() => {
        const secs = (Date.now() - startedAt) / 1000;
        setElapsedSec(secs);
        if (secs >= 25) {
          void handleStopAndAnalyze();
        }
      }, 200);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone access was blocked. Please allow microphone permission in your browser and try again.'
          : err instanceof Error
          ? err.message
          : 'Could not start microphone recording.';
      setErrorMessage(msg);
      setStageState(analysis ? 'result' : 'idle');
    }
  };

  const handleStopAndAnalyze = async () => {
    const session = recorderRef.current;
    if (!session) return;
    recorderRef.current = null;

    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    setStageState('analyzing');
    setErrorMessage(null);

    try {
      const audio = await session.stop();
      setRecordedAudio(audio);

      if (audio.durationSec < 0.45) {
        setErrorMessage('That recording was very short. Hold on for a second and speak the full sentence aloud.');
        setStageState('idle');
        return;
      }

      const response = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: audio.base64,
          mimeType: audio.mimeType,
          targetSentence: sentence.text,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as PronunciationAnalysis & {
        error?: string;
      };

      if (!response.ok || !Array.isArray(data.words)) {
        const fallback =
          response.status === 404
            ? 'The pronunciation analysis endpoint (/api/analyze) was not found on this deployment. Please redeploy with the API functions and GEMINI_API_KEY configured.'
            : `Could not evaluate your pronunciation (status ${response.status}). Please try again.`;
        throw new Error(data.error || fallback);
      }

      setAnalysis(data);
      setStageState('result');
      onAnalysisComplete(sentence, data);

      const firstFlaggedIndex = data.words.findIndex((w) => w.status !== 'correct');
      setSelectedWordIndex(firstFlaggedIndex >= 0 ? firstFlaggedIndex : null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Something went wrong while analyzing your recording.'
      );
      setStageState('idle');
    }
  };

  const handlePlayOwnVoice = () => {
    if (!recordedAudio?.blobUrl) return;
    if (isPlayingOwnVoice) {
      stopOwnPlayback();
      return;
    }
    const audio = new Audio(recordedAudio.blobUrl);
    ownAudioRef.current = audio;
    setIsPlayingOwnVoice(true);
    audio.onended = () => setIsPlayingOwnVoice(false);
    audio.onerror = () => setIsPlayingOwnVoice(false);
    void audio.play().catch(() => setIsPlayingOwnVoice(false));
  };

  const handleSelectWord = (index: number) => {
    setSelectedWordIndex(index);
    const tipEl = tipRefs.current.get(index);
    if (tipEl) {
      tipEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customDraft.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 3) return;
    onSubmitCustomSentence(cleaned);
    setCustomDraft('');
    onCloseCustomEditor();
  };

  const wordsToPractice =
    analysis?.words
      .map((w, index) => ({ ...w, index }))
      .filter((w) => w.status !== 'correct') ?? [];

  const sentenceTokens = sentence.text.split(/\s+/);
  const wordCount = countWords(sentence.text);

  const getWordMatch = (token: string, tokenIndex: number): { item: WordFeedback; index: number } | null => {
    if (!analysis?.words?.length) return null;
    if (
      analysis.words[tokenIndex] &&
      normalizeWord(analysis.words[tokenIndex].word) === normalizeWord(token)
    ) {
      return { item: analysis.words[tokenIndex], index: tokenIndex };
    }
    const normalizedToken = normalizeWord(token);
    const exactMatchIdx = analysis.words.findIndex(
      (w) => normalizeWord(w.word) === normalizedToken
    );
    if (exactMatchIdx >= 0) {
      return { item: analysis.words[exactMatchIdx], index: exactMatchIdx };
    }
    if (analysis.words[tokenIndex]) {
      return { item: analysis.words[tokenIndex], index: tokenIndex };
    }
    return null;
  };

  const isSentenceLoading = loadingAudioKey === 'sentence-normal';
  const isSentencePlaying = activeAudioKey === 'sentence-normal';
  const isSlowLoading = loadingAudioKey === 'sentence-slow';
  const isSlowPlaying = activeAudioKey === 'sentence-slow';
  const combinedError = errorMessage || audioError;

  return (
    <div className="space-y-6">
      {/* Inline Custom Sentence Drawer */}
      {customEditorOpen && (
        <form
          onSubmit={handleCustomSubmit}
          className="bg-white border border-[#CBD5E1] rounded-xl p-5 sm:p-6"
        >
          <div className="flex items-start justify-between gap-4 mb-3">
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                Practice your own sentence
              </h2>
              <p className="text-sm text-[#475569] mt-0.5">
                Paste a line from homework, a presentation, or any phrase you want to say clearly.
              </p>
            </div>
            <button
              type="button"
              onClick={onCloseCustomEditor}
              className="p-2 text-[#64748B] hover:text-[#0F172A] rounded-lg hover:bg-[#F1F5F9] transition-colors shrink-0"
              aria-label="Close custom sentence editor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
            <div className="flex-1">
              <label htmlFor="custom-sentence-input" className="sr-only">
                Custom sentence
              </label>
              <textarea
                ref={customInputRef}
                id="custom-sentence-input"
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                rows={2}
                maxLength={280}
                placeholder="Example: Although the rhythm felt unfamiliar, I practiced it carefully."
                className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-[15px] text-[#0F172A] placeholder:text-[#94A3B8] focus:bg-white focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15 resize-none"
              />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onCloseCustomEditor}
                className="px-4 py-2.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] rounded-lg hover:bg-[#F1F5F9] transition-colors whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={customDraft.trim().length < 3}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#CBD5E1] disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Load Sentence
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Main Two-Zone Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.42fr)_minmax(340px,1fr)] gap-8 items-start">
        {/* Left Zone: Speaking Stage */}
        <section className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 lg:p-10 flex flex-col">
          {/* Unboxed Metadata Row */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-[#E2E8F0]">
            <div className="flex items-center gap-2 text-xs sm:text-[13px] font-medium text-[#475569]">
              <span>{sentence.isCustom ? 'Custom sentence' : sentence.category}</span>
              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
              <span>{sentence.difficulty}</span>
              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
              <span className="tabular-nums">{wordCount} {wordCount === 1 ? 'word' : 'words'}</span>
            </div>

            {!sentence.isCustom && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onPrevSentence}
                  className="p-2 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors"
                  aria-label="Previous sentence"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono tabular-nums text-[#64748B] px-1.5">
                  {sentenceIndex + 1} / {totalSentences}
                </span>
                <button
                  type="button"
                  onClick={onNextSentence}
                  className="p-2 text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] rounded-lg transition-colors"
                  aria-label="Next sentence"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* Interactive Sentence Prompt */}
          <div className="py-10 sm:py-12 min-h-[200px] flex flex-col justify-center">
            <h1
              className="font-display text-[#0F172A] leading-[1.35] tracking-[-0.015em] text-balance"
              style={{ fontSize: 'clamp(1.75rem, 3.1vw, 2.55rem)' }}
            >
              {analysis
                ? sentenceTokens.map((token, idx) => {
                    const match = getWordMatch(token, idx);
                    const status = match?.item.status ?? 'correct';
                    const isSelected = match !== null && selectedWordIndex === match.index;

                    const statusStyles =
                      status === 'missed'
                        ? 'text-[#BE123C] bg-[#FFF1F2] decoration-[#BE123C] decoration-dashed underline-offset-[6px] underline decoration-2'
                        : status === 'needs_work'
                        ? 'text-[#B45309] bg-[#FFFBEB] decoration-[#D97706] underline-offset-[6px] underline decoration-2'
                        : 'text-[#0F172A] decoration-[#047857]/40 underline-offset-[6px] hover:underline';

                    const selectedRing = isSelected
                      ? status === 'missed'
                        ? 'ring-2 ring-[#BE123C]/40'
                        : status === 'needs_work'
                        ? 'ring-2 ring-[#D97706]/50'
                        : 'ring-2 ring-[#047857]/30'
                      : '';

                    return (
                      <span key={`${token}-${idx}`} className="inline-block mr-[0.26em] mb-1.5">
                        <button
                          type="button"
                          onClick={() => match && handleSelectWord(match.index)}
                          className={`font-display rounded-md px-1 -mx-1 py-0.5 transition-colors cursor-pointer ${statusStyles} ${selectedRing}`}
                          title={
                            status === 'missed'
                              ? 'Missed — click to see tip'
                              : status === 'needs_work'
                              ? 'Needs work — click to see tip'
                              : 'Clear pronunciation'
                          }
                        >
                          {token}
                        </button>
                      </span>
                    );
                  })
                : sentence.text}
            </h1>

            {analysis ? (
              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-[#475569]">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-[#047857]" aria-hidden="true" />
                  <span>Clear</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#B45309]" aria-hidden="true" />
                  <span>Needs work</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <XCircle className="w-3.5 h-3.5 text-[#BE123C]" aria-hidden="true" />
                  <span>Missed</span>
                </span>
                <span className="text-[#64748B]">Click any highlighted word to focus its tip.</span>
              </div>
            ) : (
              <p className="mt-5 text-[15px] text-[#475569] leading-relaxed max-w-xl">
                {sentence.focusNote}
              </p>
            )}
          </div>

          {/* Live Acoustic Waveform */}
          <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-3 mb-6">
            <WaveformCanvas
              mode={stageState === 'recording' ? 'recording' : stageState === 'analyzing' ? 'analyzing' : 'idle'}
              getAnalyser={() => recorderRef.current?.getAnalyser() ?? null}
            />
          </div>

          {/* Error Banner */}
          {combinedError && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239] flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{combinedError}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  onClearAudioError();
                }}
                className="text-[#9F1239]/70 hover:text-[#9F1239] shrink-0"
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Primary & Secondary Audio Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              {stageState === 'recording' ? (
                <button
                  type="button"
                  onClick={() => void handleStopAndAnalyze()}
                  className="inline-flex items-center gap-2.5 px-6 py-3 rounded-lg bg-[#BE123C] hover:bg-[#9F1239] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" aria-hidden="true" />
                  <span>Stop &amp; Check</span>
                  <span className="font-mono tabular-nums text-white/90 pl-1 border-l border-white/25">
                    {formatTimer(elapsedSec)}
                  </span>
                </button>
              ) : stageState === 'analyzing' ? (
                <button
                  type="button"
                  disabled
                  className="inline-flex items-center gap-2.5 px-6 py-3 rounded-lg bg-[#1D4ED8]/80 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-wait"
                >
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Checking speech...</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStartRecording()}
                  className="inline-flex items-center gap-2.5 px-6 py-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Mic className="w-4 h-4" aria-hidden="true" />
                  <span>{analysis ? 'Speak Again' : 'Record Sentence'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={stageState === 'recording' || isSentenceLoading}
                onClick={() => void onPlayReference(sentence.text, false, 'sentence-normal')}
                className={`inline-flex items-center gap-2 px-4 py-3 rounded-lg border text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isSentencePlaying
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                {isSentenceLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
                <span>Listen</span>
              </button>

              <button
                type="button"
                disabled={stageState === 'recording' || isSlowLoading}
                onClick={() => void onPlayReference(sentence.text, true, 'sentence-slow')}
                className={`inline-flex items-center gap-2 px-4 py-3 rounded-lg border text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isSlowPlaying
                    ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                    : 'border-[#CBD5E1] bg-white text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                {isSlowLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
                <span>Slow</span>
              </button>
            </div>

            {recordedAudio && stageState !== 'recording' && (
              <button
                type="button"
                onClick={handlePlayOwnVoice}
                className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isPlayingOwnVoice
                    ? 'bg-[#F1F5F9] text-[#0F172A]'
                    : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9]'
                }`}
              >
                {isPlayingOwnVoice ? (
                  <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Your Voice</span>
              </button>
            )}
          </div>
        </section>

        {/* Right Zone: Coach Feedback Deck */}
        <aside className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 flex flex-col">
          {stageState === 'analyzing' ? (
            <div className="space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-[#0F172A]">Listening carefully</h2>
                <p className="text-sm text-[#475569] mt-1">
                  Checking every word, vowel sound, and syllable stress in your recording.
                </p>
              </div>
              <div className="space-y-4 pt-2 border-t border-[#E2E8F0]">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="space-y-2 py-2">
                    <div className="h-4 w-28 bg-[#F1F5F9] rounded animate-pulse" />
                    <div className="h-3.5 w-full bg-[#F8FAFC] rounded animate-pulse" />
                    <div className="h-3.5 w-4/5 bg-[#F8FAFC] rounded animate-pulse" />
                  </div>
                ))}
              </div>
            </div>
          ) : analysis ? (
            <div className="space-y-6">
              {/* Summary Header */}
              <div className="pb-5 border-b border-[#E2E8F0]">
                <div className="flex items-baseline justify-between gap-4">
                  <div className="flex items-baseline gap-2.5">
                    <span className="font-display text-4xl font-semibold text-[#0F172A] tabular-nums">
                      {analysis.accuracyPercent}%
                    </span>
                    <span className={`text-sm font-semibold ${OVERALL_LABEL[analysis.overallStatus].className}`}>
                      {OVERALL_LABEL[analysis.overallStatus].label}
                    </span>
                  </div>
                  <span className="text-xs font-medium text-[#64748B] tabular-nums">
                    {wordsToPractice.length === 0
                      ? 'All words clear'
                      : `${wordsToPractice.length} ${wordsToPractice.length === 1 ? 'word' : 'words'} to fix`}
                  </span>
                </div>
                <p className="text-[15px] text-[#334155] leading-relaxed mt-3">
                  {analysis.encouragement}
                </p>
                <div className="mt-4 pt-3 border-t border-[#F1F5F9] text-xs text-[#64748B] leading-relaxed">
                  <span className="font-medium text-[#475569]">Heard: </span>
                  <span className="italic">
                    {analysis.heardSentence ? `“${analysis.heardSentence}”` : 'No clear speech detected'}
                  </span>
                </div>
              </div>

              {/* Word-by-Word Tips */}
              {wordsToPractice.length === 0 ? (
                <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/70 p-5 space-y-2">
                  <div className="flex items-center gap-2 text-[#047857] font-semibold text-sm">
                    <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Every word sounded clear</span>
                  </div>
                  <p className="text-sm text-[#065F46] leading-relaxed">
                    Great pacing and clarity across the whole sentence. Move on to the next one when you are ready.
                  </p>
                </div>
              ) : (
                <div>
                  <h2 className="text-sm font-semibold text-[#0F172A] mb-2">
                    Words to practice
                  </h2>
                  <div className="divide-y divide-[#E2E8F0]">
                    {wordsToPractice.map((item) => {
                      const wordAudioKey = `word-${item.index}-${item.word}`;
                      const isWordLoading = loadingAudioKey === wordAudioKey;
                      const isWordPlaying = activeAudioKey === wordAudioKey;
                      const isSelected = selectedWordIndex === item.index;
                      const isMissed = item.status === 'missed';

                      return (
                        <div
                          key={`${item.word}-${item.index}`}
                          ref={(el) => {
                            if (el) tipRefs.current.set(item.index, el);
                            else tipRefs.current.delete(item.index);
                          }}
                          onClick={() => setSelectedWordIndex(item.index)}
                          className={`py-4 -mx-3 px-3 rounded-lg transition-colors cursor-pointer ${
                            isSelected ? 'bg-[#F8FAFC]' : 'hover:bg-[#F8FAFC]/60'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                <span className="font-display text-xl font-medium text-[#0F172A]">
                                  {item.word}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 text-xs font-medium ${
                                    isMissed ? 'text-[#BE123C]' : 'text-[#B45309]'
                                  }`}
                                >
                                  {isMissed ? (
                                    <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  ) : (
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  )}
                                  <span>{isMissed ? 'Missed' : 'Needs work'}</span>
                                </span>
                              </div>

                              {(item.phoneticCue || item.focusArea) && (
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-xs text-[#64748B]">
                                  {item.phoneticCue && (
                                    <span className="font-mono text-[#475569]">{item.phoneticCue}</span>
                                  )}
                                  {item.phoneticCue && item.focusArea && (
                                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                  )}
                                  {item.focusArea && <span>{item.focusArea}</span>}
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void onPlayReference(item.word, true, wordAudioKey);
                              }}
                              disabled={isWordLoading}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                isWordPlaying
                                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                                  : 'border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A] hover:border-[#CBD5E1]'
                              }`}
                              aria-label={`Hear pronunciation of ${item.word}`}
                            >
                              {isWordLoading ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                              )}
                              <span>Hear</span>
                            </button>
                          </div>

                          <p className="text-sm text-[#1E293B] leading-relaxed mt-2.5">
                            {item.simpleTip}
                          </p>
                          {item.heardAs && item.status === 'needs_work' && (
                            <p className="text-xs text-[#64748B] mt-1">
                              Sounded closer to <span className="font-medium text-[#475569]">“{item.heardAs}”</span>
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Follow-Up Actions */}
              <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleStartRecording()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Try Again</span>
                </button>
                <button
                  type="button"
                  onClick={onNextSentence}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#0F172A] text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Next Sentence</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            /* Idle State Guidance */
            <div className="space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-[#0F172A]">
                  How it works
                </h2>
                <p className="text-sm text-[#475569] mt-1 leading-relaxed">
                  Read the sentence aloud at your natural pace. Your coach points out any words to improve and gives one simple tip for each.
                </p>
              </div>

              <ol className="divide-y divide-[#E2E8F0] border-t border-b border-[#E2E8F0]">
                <li className="py-4 flex gap-3.5">
                  <span className="font-mono text-xs font-medium text-[#64748B] pt-0.5 tabular-nums">01</span>
                  <div>
                    <p className="text-sm font-semibold text-[#0F172A]">Listen first if you want</p>
                    <p className="text-sm text-[#475569] mt-0.5">
                      Use Listen or Slow to hear the natural rhythm and stress.
                    </p>
                  </div>
                </li>
                <li className="py-4 flex gap-3.5">
                  <span className="font-mono text-xs font-medium text-[#64748B] pt-0.5 tabular-nums">02</span>
                  <div>
                    <p className="text-sm font-semibold text-[#0F172A]">Record your voice</p>
                    <p className="text-sm text-[#475569] mt-0.5">
                      Press Record Sentence, speak clearly, then press Stop &amp; Check.
                    </p>
                  </div>
                </li>
                <li className="py-4 flex gap-3.5">
                  <span className="font-mono text-xs font-medium text-[#64748B] pt-0.5 tabular-nums">03</span>
                  <div>
                    <p className="text-sm font-semibold text-[#0F172A]">Practice flagged words</p>
                    <p className="text-sm text-[#475569] mt-0.5">
                      Every tricky or skipped word gets a mouth-position tip and single-word playback.
                    </p>
                  </div>
                </li>
              </ol>

              {sentence.focusWords.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-[#64748B] mb-2">
                    Words to watch in this sentence
                  </p>
                  <p className="text-sm text-[#334155] leading-relaxed">
                    {sentence.focusWords.join('  ·  ')}
                  </p>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
