import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { PracticeHistoryEntry } from '../types';

interface HistoryViewProps {
  candidateLabel: string;
  entries: PracticeHistoryEntry[];
  loading: boolean;
  clearing: boolean;
  errorMessage: string | null;
  onRetrySentence: (entry: PracticeHistoryEntry) => void;
  onClearHistory: () => void;
  onGoToPractice: () => void;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function HistoryView({
  candidateLabel,
  entries,
  loading,
  clearing,
  errorMessage,
  onRetrySentence,
  onClearHistory,
  onGoToPractice,
}: HistoryViewProps) {
  const [expandedId, setExpandedId] = useState<string | null>(entries[0]?.id ?? null);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl sm:text-4xl text-[#0F172A] tracking-[-0.02em] text-balance">
            Practice history
          </h1>
          <p className="text-[15px] text-[#475569] mt-2 leading-relaxed">
            Private attempts saved for <span className="font-medium text-[#0F172A]">{candidateLabel}</span>. Only this candidate account can view or clear these records.
          </p>
        </div>

        {entries.length > 0 && !loading && (
          <button
            type="button"
            disabled={clearing}
            onClick={onClearHistory}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C] text-xs font-medium text-[#475569] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {clearing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{clearing ? 'Clearing...' : 'Clear History'}</span>
          </button>
        )}
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239] flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 flex items-center justify-center gap-2.5 text-sm text-[#475569]">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>Loading your practice history...</span>
        </div>
      ) : entries.length === 0 ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center space-y-4">
          <p className="font-display text-2xl text-[#0F172A]">No attempts saved yet</p>
          <p className="text-sm text-[#475569] max-w-md mx-auto leading-relaxed">
            Record your first sentence in the studio to see your accuracy and word-by-word coaching notes saved here under your User ID.
          </p>
          <button
            type="button"
            onClick={onGoToPractice}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
          >
            <span>Start Practicing</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl divide-y divide-[#E2E8F0]">
          {entries.map((entry) => {
            const flagged = entry.analysis.words.filter((w) => w.status !== 'correct');
            const isExpanded = expandedId === entry.id;
            const statusColor =
              entry.analysis.overallStatus === 'clear'
                ? 'text-[#047857]'
                : entry.analysis.overallStatus === 'almost'
                ? 'text-[#B45309]'
                : 'text-[#BE123C]';

            return (
              <div key={entry.id} className="p-5 sm:p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                      <span>{entry.category}</span>
                      <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                      <span className="tabular-nums">{formatDate(entry.timestamp)}</span>
                      <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                      <span className={`font-semibold tabular-nums ${statusColor}`}>
                        {entry.analysis.accuracyPercent}%
                      </span>
                      <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                      <span className="tabular-nums">
                        {flagged.length === 0
                          ? 'All words clear'
                          : `${flagged.length} ${flagged.length === 1 ? 'word' : 'words'} flagged`}
                      </span>
                    </div>
                    <p className="font-display text-lg text-[#0F172A] leading-snug">
                      {entry.targetSentence}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {flagged.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E2E8F0] text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>{isExpanded ? 'Hide Tips' : 'View Tips'}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRetrySentence(entry)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Practice Again</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {isExpanded && flagged.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-[#E2E8F0] divide-y divide-[#F1F5F9]">
                    {flagged.map((wordItem, idx) => {
                      const isMissed = wordItem.status === 'missed';
                      return (
                        <div key={`${entry.id}-${wordItem.word}-${idx}`} className="py-2.5 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4 text-sm">
                          <div className="flex items-center gap-2 min-w-[150px] shrink-0">
                            {isMissed ? (
                              <XCircle className="w-3.5 h-3.5 text-[#BE123C] shrink-0" aria-hidden="true" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] shrink-0" aria-hidden="true" />
                            )}
                            <span className="font-medium text-[#0F172A]">{wordItem.word}</span>
                          </div>
                          <p className="text-[#475569] leading-relaxed">{wordItem.simpleTip}</p>
                        </div>
                      );
                    })}
                  </div>
                )}

                {flagged.length === 0 && (
                  <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#047857]">
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{entry.analysis.encouragement}</span>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
