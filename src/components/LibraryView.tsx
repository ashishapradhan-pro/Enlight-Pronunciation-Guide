import { useState } from 'react';
import { ArrowRight, Loader2, Volume2 } from 'lucide-react';
import type { PracticeSentence, SentenceCategory } from '../types';
import { countWords, SENTENCE_CATEGORIES } from '../data/sentences';

interface LibraryViewProps {
  sentences: PracticeSentence[];
  activeSentenceId: string;
  onSelectSentence: (sentence: PracticeSentence) => void;
  onPlayReference: (text: string, slow: boolean, keyId: string) => Promise<void>;
  activeAudioKey: string | null;
  loadingAudioKey: string | null;
}

export default function LibraryView({
  sentences,
  activeSentenceId,
  onSelectSentence,
  onPlayReference,
  activeAudioKey,
  loadingAudioKey,
}: LibraryViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<'All' | SentenceCategory>('All');

  const filtered =
    selectedCategory === 'All'
      ? sentences
      : sentences.filter((s) => s.category === selectedCategory);

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl sm:text-4xl text-[#0F172A] tracking-[-0.02em] text-balance">
            Sentence library
          </h1>
          <p className="text-[15px] text-[#475569] mt-2 leading-relaxed">
            Pick a focus sound or difficulty level to drill specific pronunciation habits in short, everyday sentences.
          </p>
        </div>
        <p className="text-xs font-medium text-[#64748B] tabular-nums whitespace-nowrap">
          {filtered.length} {filtered.length === 1 ? 'sentence' : 'sentences'}
        </p>
      </div>

      {/* Interactive Category Filter Control */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#E2E8F0]/60 rounded-lg w-fit">
        {(['All', ...SENTENCE_CATEGORIES] as const).map((cat) => {
          const isActive = selectedCategory === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-white text-[#0F172A] shadow-sm'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {/* Clean Single-Elevation List */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl divide-y divide-[#E2E8F0]">
        {filtered.map((item) => {
          const audioKey = `lib-${item.id}`;
          const isPlaying = activeAudioKey === audioKey;
          const isLoading = loadingAudioKey === audioKey;
          const isCurrent = item.id === activeSentenceId;

          return (
            <div
              key={item.id}
              className={`p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                isCurrent ? 'bg-[#F8FAFC]' : 'hover:bg-[#F8FAFC]/60'
              }`}
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-medium text-[#64748B]">
                  <span>{item.category}</span>
                  <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                  <span>{item.difficulty}</span>
                  <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                  <span className="tabular-nums">{countWords(item.text)} words</span>
                </div>
                <p className="font-display text-lg sm:text-xl text-[#0F172A] leading-snug">
                  {item.text}
                </p>
                <p className="text-sm text-[#475569] leading-relaxed">
                  {item.focusNote}
                </p>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void onPlayReference(item.text, false, audioKey)}
                  disabled={isLoading}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isPlaying
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#CBD5E1] bg-white text-[#475569] hover:text-[#0F172A]'
                  }`}
                  aria-label={`Listen to: ${item.text}`}
                >
                  {isLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Listen</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectSentence(item)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isCurrent
                      ? 'bg-[#0F172A] text-white'
                      : 'bg-[#1D4ED8] hover:bg-[#1E40AF] text-white'
                  }`}
                >
                  <span>{isCurrent ? 'Open Stage' : 'Practice'}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
