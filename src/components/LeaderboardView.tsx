import { useMemo, useState } from 'react';
import { Award, Crown, Loader2, RefreshCw, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '../types';
import {
  getLevelProgressPercent,
  getNextLevel,
  LEVEL_TIERS,
} from '../lib/leaderboardStore';

type RankMetric = 'points' | 'accuracy' | 'attempts';

interface LeaderboardViewProps {
  entries: LeaderboardEntry[];
  currentUserId: string;
  loading: boolean;
  errorMessage: string | null;
  onRefresh: () => void;
  onGoToPractice: () => void;
}

const AVATAR_TONES = [
  { bg: 'bg-[#1E3A5F]', text: 'text-white' },
  { bg: 'bg-[#3F6212]', text: 'text-white' },
  { bg: 'bg-[#7C2D12]', text: 'text-white' },
  { bg: 'bg-[#475569]', text: 'text-white' },
  { bg: 'bg-[#0F766E]', text: 'text-white' },
  { bg: 'bg-[#6D4C41]', text: 'text-white' },
  { bg: 'bg-[#1D4ED8]', text: 'text-white' },
  { bg: 'bg-[#5B21B6]', text: 'text-white' },
];

function getAvatarTone(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'C';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatMetricValue(entry: LeaderboardEntry, metric: RankMetric): string {
  if (metric === 'accuracy') return `${entry.avgAccuracy}%`;
  if (metric === 'attempts') return `${entry.attemptsCount} ${entry.attemptsCount === 1 ? 'sent.' : 'sent.'}`;
  return `${entry.points.toLocaleString()} pts`;
}

function formatScoreOnly(entry: LeaderboardEntry, metric: RankMetric): { value: string; unit: string } {
  if (metric === 'accuracy') return { value: `${entry.avgAccuracy}%`, unit: 'clarity' };
  if (metric === 'attempts') {
    return {
      value: entry.attemptsCount.toLocaleString(),
      unit: entry.attemptsCount === 1 ? 'sentence' : 'sentences',
    };
  }
  return { value: entry.points.toLocaleString(), unit: 'pts' };
}

export default function LeaderboardView({
  entries,
  currentUserId,
  loading,
  errorMessage,
  onRefresh,
  onGoToPractice,
}: LeaderboardViewProps) {
  const [metric, setMetric] = useState<RankMetric>('points');

  const ranked = useMemo(() => {
    const copy = [...entries];
    copy.sort((a, b) => {
      if (metric === 'accuracy') {
        if (b.avgAccuracy !== a.avgAccuracy) return b.avgAccuracy - a.avgAccuracy;
        if (b.points !== a.points) return b.points - a.points;
      } else if (metric === 'attempts') {
        if (b.attemptsCount !== a.attemptsCount) return b.attemptsCount - a.attemptsCount;
        if (b.points !== a.points) return b.points - a.points;
      } else {
        if (b.points !== a.points) return b.points - a.points;
        if (b.avgAccuracy !== a.avgAccuracy) return b.avgAccuracy - a.avgAccuracy;
      }
      return a.displayName.localeCompare(b.displayName);
    });
    return copy;
  }, [entries, metric]);

  const totalCandidates = ranked.length;
  const myIndex = ranked.findIndex((e) => e.userId === currentUserId);
  const myEntry = myIndex >= 0 ? ranked[myIndex] : null;
  const myRank = myIndex >= 0 ? myIndex + 1 : null;

  const topPercent =
    myRank !== null && totalCandidates > 0
      ? Math.max(1, Math.ceil((myRank / totalCandidates) * 100))
      : null;

  const nextLevel = myEntry ? getNextLevel(myEntry.points) : LEVEL_TIERS[1];
  const progressPct = myEntry ? getLevelProgressPercent(myEntry.points) : 0;

  const first = ranked[0] ?? null;
  const second = ranked[1] ?? null;
  const third = ranked[2] ?? null;
  const rest = ranked.slice(3, 50);

  const aboveEntry = myIndex > 0 ? ranked[myIndex - 1] : null;
  const gapToNext =
    aboveEntry && myEntry && metric === 'points'
      ? Math.max(1, aboveEntry.points - myEntry.points)
      : null;

  return (
    <div className="space-y-6">
      {/* Warm Ivory & Gold Ranks Header Banner */}
      <section className="rounded-2xl border border-[#EFE6D2] bg-gradient-to-r from-[#FFFFFF] via-[#FFFDF8] to-[#FBF3E0] px-6 sm:px-8 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#F3D58D] to-[#C89B3C] flex items-center justify-center shadow-sm shrink-0">
            <Trophy className="w-6 h-6 text-[#0B192C]" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide text-[#9A6F18]">
              Leaderboard
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#0F172A] tracking-[-0.02em]">
              Ranks
            </h1>
            <p className="text-xs sm:text-sm text-[#64748B] mt-0.5">
              Live standings updated whenever a candidate finishes a sentence.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#E5D7B8] bg-white hover:bg-[#FFFBF0] text-[#0F172A] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>Refresh</span>
        </button>
      </section>

      {/* Interactive Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Rank candidates by"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-[#E2E8F0]"
        >
          {(
            [
              { id: 'points', label: 'Points', hint: 'Total score' },
              { id: 'accuracy', label: 'Clarity', hint: 'Avg accuracy' },
              { id: 'attempts', label: 'Practice', hint: 'Sentences' },
            ] as const
          ).map((tab) => {
            const active = metric === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMetric(tab.id)}
                className={`px-4 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#0B192C] text-white'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <p className="text-xs font-medium text-[#64748B] tabular-nums">
          {totalCandidates} {totalCandidates === 1 ? 'candidate' : 'candidates'} ranked
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]"
        >
          {errorMessage}
        </div>
      )}

      {/* Main Two-Column Ranks Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(290px,0.82fr)_minmax(0,1.58fr)] gap-6 items-start">
        {/* Left Column: Your Standing Navy Card + Encouragement + Points Guide */}
        <div className="space-y-4">
          <section className="rounded-2xl bg-gradient-to-br from-[#0B192C] via-[#10243E] to-[#1A3152] text-white p-6 space-y-6">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold tracking-wide text-[#E5C168]">
                  Your standing
                </p>
                <p className="font-display text-4xl font-semibold tracking-[-0.02em] tabular-nums">
                  {myEntry && topPercent !== null ? `Top ${topPercent}%` : 'Unranked'}
                </p>
                <p className="text-xs text-white/75 pt-0.5 tabular-nums">
                  {myRank !== null
                    ? `You are #${myRank} of ${totalCandidates} ${totalCandidates === 1 ? 'candidate' : 'candidates'}.`
                    : 'Record one sentence to join the board.'}
                </p>
              </div>

              {myEntry && (
                <div
                  className={`w-12 h-12 rounded-full ring-2 ring-[#E5C168] flex items-center justify-center font-semibold text-sm shrink-0 ${
                    getAvatarTone(myEntry.candidateId || myEntry.displayName).bg
                  }`}
                >
                  {getInitials(myEntry.displayName)}
                </div>
              )}
            </div>

            <div className="flex items-start justify-between gap-4 pt-1 flex-wrap sm:flex-nowrap">
              <div className="min-w-0 shrink-0">
                <p className="text-lg font-semibold tabular-nums leading-7">
                  {(myEntry?.points ?? 0).toLocaleString()}
                </p>
                <p className="text-[11px] text-white/65">points</p>
              </div>
              <div className="min-w-0">
                <p className="text-base font-semibold leading-7 whitespace-nowrap">
                  {myEntry?.level ?? 'Beginner'}
                </p>
                <p className="text-[11px] text-white/65">level</p>
              </div>
              <div className="min-w-0 shrink-0 text-right">
                <p className="text-lg font-semibold tabular-nums leading-7">
                  {myEntry ? `${myEntry.avgAccuracy}%` : '—'}
                </p>
                <p className="text-[11px] text-white/65">avg clarity</p>
              </div>
            </div>

            <div className="pt-4 border-t border-white/15 space-y-2">
              {nextLevel ? (
                <>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white/80">
                      Next: <span className="text-[#E5C168] font-semibold">{nextLevel.level}</span> at{' '}
                      <span className="tabular-nums">{nextLevel.minPoints.toLocaleString()} pts</span>
                    </span>
                    <span className="font-mono text-[11px] text-white/70 tabular-nums">
                      {progressPct}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#D4A645] to-[#F3D58D] transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#E5C168] font-medium inline-flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Top tier reached — Expert level.</span>
                </p>
              )}
            </div>
          </section>

          {/* Standing Encouragement Card */}
          <div className="rounded-2xl bg-white border border-[#E2E8F0] p-5 text-sm text-[#334155] leading-relaxed">
            {myRank === 1 ? (
              <span>You are leading the board. Keep practicing sentences to stay at #1.</span>
            ) : gapToNext !== null && aboveEntry ? (
              <span>
                Earn <span className="font-semibold text-[#0F172A] tabular-nums">{gapToNext.toLocaleString()} more pts</span>{' '}
                to catch <span className="font-semibold text-[#0F172A]">{aboveEntry.displayName}</span> at #{myRank! - 1}.
              </span>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <span>Practice a sentence to climb the board.</span>
                <button
                  type="button"
                  onClick={onGoToPractice}
                  className="text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Practice now
                </button>
              </div>
            )}
          </div>

          {/* Transparent Points Breakdown */}
          <div className="rounded-2xl bg-white border border-[#E2E8F0] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#0F172A]">How points work</h2>
            <ul className="space-y-1.5 text-xs text-[#475569] leading-relaxed">
              <li className="flex justify-between gap-2">
                <span>Each completed sentence</span>
                <span className="font-mono text-[#0F172A] tabular-nums">+5 pts</span>
              </li>
              <li className="flex justify-between gap-2">
                <span>Clarity bonus (up to 100%)</span>
                <span className="font-mono text-[#0F172A] tabular-nums">up to +10 pts</span>
              </li>
              <li className="flex justify-between gap-2">
                <span>Zero flagged words (95%+)</span>
                <span className="font-mono text-[#0F172A] tabular-nums">+10 pts</span>
              </li>
            </ul>
            <div className="pt-3 border-t border-[#F1F5F9] space-y-1.5 text-[11px] text-[#64748B]">
              {LEVEL_TIERS.map((tier, idx) => {
                const nextTier = LEVEL_TIERS[idx + 1];
                const rangeLabel = nextTier
                  ? `${tier.minPoints.toLocaleString()}–${(nextTier.minPoints - 1).toLocaleString()} pts`
                  : `${tier.minPoints.toLocaleString()}+ pts`;
                return (
                  <div key={tier.level} className="flex justify-between gap-2">
                    <span className="font-medium text-[#475569]">{tier.level}</span>
                    <span className="font-mono tabular-nums">{rangeLabel}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Top 3 Podium + Ranked Table */}
        <section className="rounded-2xl bg-white border border-[#E2E8F0] overflow-hidden">
          <div className="px-6 py-4 border-b border-[#F1F5F9] flex items-center justify-between gap-4">
            <h2 className="font-display text-lg font-medium text-[#0F172A]">
              Top Candidates
            </h2>
            <span className="text-xs text-[#64748B] tabular-nums">
              {ranked.length === 0
                ? 'Waiting for first attempt'
                : `Top ${Math.min(50, ranked.length)} of ${totalCandidates}`}
            </span>
          </div>

          {loading ? (
            <div className="py-16 flex items-center justify-center gap-2.5 text-sm text-[#475569]">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>Loading leaderboard...</span>
            </div>
          ) : ranked.length === 0 ? (
            <div className="py-16 px-6 text-center space-y-3">
              <p className="font-display text-xl text-[#0F172A]">No rankings yet</p>
              <p className="text-sm text-[#64748B] max-w-sm mx-auto">
                Finish your first pronunciation practice sentence to appear on the podium.
              </p>
              <button
                type="button"
                onClick={onGoToPractice}
                className="px-5 py-2.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Start Practicing
              </button>
            </div>
          ) : (
            <>
              {/* Podium Stage: 2nd (left) · 1st (center) · 3rd (right) */}
              <div className="px-4 sm:px-8 pt-10 pb-0 bg-gradient-to-b from-[#FFFFFF] via-[#FFFCF5] to-[#FAF4E8]/70 border-b border-[#EFE6D2]">
                <div className="grid grid-cols-3 gap-2 sm:gap-5 items-end max-w-[540px] mx-auto">
                  {/* 2nd Place */}
                  <PodiumSlot
                    rank={2}
                    entry={second}
                    metric={metric}
                    isCurrentUser={second?.userId === currentUserId}
                  />

                  {/* 1st Place */}
                  <PodiumSlot
                    rank={1}
                    entry={first}
                    metric={metric}
                    isCurrentUser={first?.userId === currentUserId}
                  />

                  {/* 3rd Place */}
                  <PodiumSlot
                    rank={3}
                    entry={third}
                    metric={metric}
                    isCurrentUser={third?.userId === currentUserId}
                  />
                </div>
              </div>

              {/* Ranked List Rows (4+) */}
              {rest.length > 0 && (
                <div className="divide-y divide-[#F1F5F9]">
                  {rest.map((entry, idx) => {
                    const rank = idx + 4;
                    const isMe = entry.userId === currentUserId;
                    const tone = getAvatarTone(entry.candidateId || entry.displayName);
                    const score = formatScoreOnly(entry, metric);

                    return (
                      <div
                        key={entry.userId}
                        className={`px-5 sm:px-6 py-3.5 flex items-center justify-between gap-4 transition-colors ${
                          isMe ? 'bg-[#FFFBF0]' : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <span className="w-6 text-right font-mono text-xs font-medium text-[#64748B] tabular-nums shrink-0">
                            {rank}
                          </span>
                          <div
                            className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${tone.bg} ${tone.text}`}
                          >
                            {getInitials(entry.displayName)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-semibold text-[#0F172A] truncate">
                                {entry.displayName}
                              </span>
                              {isMe && (
                                <span className="text-[11px] font-semibold text-[#9A6F18] shrink-0">
                                  You
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-xs text-[#64748B] truncate">
                              <span>{entry.candidateId}</span>
                              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                              <span>{entry.level}</span>
                              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                              <span className="tabular-nums">{entry.avgAccuracy}% clarity</span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="text-sm font-semibold text-[#0F172A] tabular-nums">
                            {score.value}
                          </span>{' '}
                          <span className="text-xs text-[#64748B]">{score.unit}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

interface PodiumSlotProps {
  rank: 1 | 2 | 3;
  entry: LeaderboardEntry | null;
  metric: RankMetric;
  isCurrentUser: boolean;
}

function PodiumSlot({ rank, entry, metric, isCurrentUser }: PodiumSlotProps) {
  const isFirst = rank === 1;
  const isSecond = rank === 2;

  const pedestalHeight = isFirst ? 'h-24 sm:h-28' : isSecond ? 'h-16 sm:h-20' : 'h-12 sm:h-16';
  const pedestalStyle = isFirst
    ? 'bg-gradient-to-b from-[#FCEAB9] to-[#F3DC9B] border-[#E8C974]'
    : isSecond
    ? 'bg-gradient-to-b from-[#F1F5F9] to-[#E2E8F0] border-[#CBD5E1]'
    : 'bg-gradient-to-b from-[#F7E5D0] to-[#EDD0AE] border-[#DFB98C]';

  const avatarSize = isFirst ? 'w-16 h-16 sm:w-20 sm:h-20 text-lg sm:text-xl' : 'w-12 h-12 sm:w-16 sm:h-16 text-sm sm:text-base';
  const ringStyle = isFirst
    ? 'ring-[3px] ring-[#D4A645]'
    : isSecond
    ? 'ring-[3px] ring-[#94A3B8]'
    : 'ring-[3px] ring-[#C08552]';

  if (!entry) {
    return (
      <div className="flex flex-col items-center">
        <div
          className={`${avatarSize} rounded-full border-2 border-dashed border-[#CBD5E1] bg-[#F8FAFC] flex items-center justify-center text-xs text-[#94A3B8] mb-2`}
        >
          —
        </div>
        <p className="text-xs font-medium text-[#94A3B8] mb-3">Open spot</p>
        <div
          className={`w-full ${pedestalHeight} rounded-t-xl border-t border-x border-dashed border-[#CBD5E1] bg-[#F8FAFC] flex items-center justify-center`}
        >
          <span className="w-7 h-7 rounded-full border border-[#CBD5E1] bg-white text-xs font-semibold text-[#64748B] flex items-center justify-center tabular-nums">
            {rank}
          </span>
        </div>
      </div>
    );
  }

  const tone = getAvatarTone(entry.candidateId || entry.displayName);

  return (
    <div className="flex flex-col items-center text-center">
      <div className="relative mb-2.5 flex flex-col items-center">
        {isFirst && (
          <Crown
            className="w-5 h-5 text-[#C89B3C] fill-[#F3D58D] mb-1"
            aria-hidden="true"
          />
        )}
        <div
          className={`${avatarSize} ${ringStyle} rounded-full flex items-center justify-center font-semibold ${tone.bg} ${tone.text}`}
        >
          {getInitials(entry.displayName)}
        </div>
      </div>

      <p className="text-xs sm:text-sm font-semibold text-[#0F172A] max-w-full truncate px-1">
        {entry.displayName}
      </p>
      {isCurrentUser && (
        <span className="text-[11px] font-semibold text-[#9A6F18]">You</span>
      )}
      <p className="text-[11px] text-[#64748B] mt-0.5">{entry.level}</p>
      <p className="text-xs font-semibold text-[#0F172A] tabular-nums mt-1 mb-3">
        {formatMetricValue(entry, metric)}
      </p>

      <div
        className={`w-full ${pedestalHeight} rounded-t-xl border-t border-x ${pedestalStyle} flex items-center justify-center`}
      >
        <span className="w-7 h-7 rounded-full border border-[#0F172A]/15 bg-white text-xs font-bold text-[#0F172A] flex items-center justify-center shadow-xs tabular-nums">
          {rank}
        </span>
      </div>
    </div>
  );
}
