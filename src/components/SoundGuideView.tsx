import { ArrowRight, Loader2, Volume2 } from 'lucide-react';
import type { SoundGuideItem } from '../types';
import { SOUND_GUIDE_ITEMS } from '../data/sentences';

interface SoundGuideViewProps {
  onPracticeSample: (sentenceId: string) => void;
  onPlayReference: (text: string, slow: boolean, keyId: string) => Promise<void>;
  activeAudioKey: string | null;
  loadingAudioKey: string | null;
}

export default function SoundGuideView({
  onPracticeSample,
  onPlayReference,
  activeAudioKey,
  loadingAudioKey,
}: SoundGuideViewProps) {
  return (
    <div className="space-y-8">
      <div className="max-w-2xl">
        <h1 className="font-display text-3xl sm:text-4xl text-[#0F172A] tracking-[-0.02em] text-balance">
          Quick sound guide
        </h1>
        <p className="text-[15px] text-[#475569] mt-2 leading-relaxed">
          Plain-language mouth position tips for the six sounds students trip over most. Click any example word to hear it slowly.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        {SOUND_GUIDE_ITEMS.map((item: SoundGuideItem) => (
          <article
            key={item.id}
            className="bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col justify-between gap-5"
          >
            <div className="space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-xl font-medium text-[#0F172A]">
                  {item.title}
                </h2>
                <span className="font-mono text-xs text-[#64748B] whitespace-nowrap shrink-0">
                  {item.pattern}
                </span>
              </div>
              <p className="text-sm text-[#334155] leading-relaxed">
                {item.mouthTip}
              </p>
              <p className="text-xs text-[#64748B] font-medium pt-1">
                Contrast: <span className="text-[#475569]">{item.contrastPair}</span>
              </p>
            </div>

            <div className="space-y-4 pt-4 border-t border-[#E2E8F0]">
              <div className="flex flex-wrap items-center gap-2">
                {item.examples.map((word) => {
                  const keyId = `guide-${item.id}-${word}`;
                  const isLoading = loadingAudioKey === keyId;
                  const isPlaying = activeAudioKey === keyId;

                  return (
                    <button
                      key={word}
                      type="button"
                      onClick={() => void onPlayReference(word, true, keyId)}
                      disabled={isLoading}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isPlaying
                          ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:border-[#CBD5E1]'
                      }`}
                    >
                      {isLoading ? (
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Volume2 className="w-3 h-3 text-[#64748B]" aria-hidden="true" />
                      )}
                      <span>{word}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => onPracticeSample(item.sampleSentenceId)}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1D4ED8] hover:text-[#1E40AF] transition-colors whitespace-nowrap cursor-pointer"
              >
                <span>Practice a sentence</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
