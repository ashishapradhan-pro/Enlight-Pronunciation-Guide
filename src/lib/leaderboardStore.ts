import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { CandidateLevel, LeaderboardEntry, PracticeHistoryEntry } from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

export const LEVEL_TIERS: { level: CandidateLevel; minPoints: number }[] = [
  { level: 'Newcomer', minPoints: 0 },
  { level: 'Builder', minPoints: 200 },
  { level: 'Operator', minPoints: 600 },
  { level: 'Engineer', minPoints: 1200 },
  { level: 'Architect', minPoints: 2500 },
  { level: 'Founder', minPoints: 5000 },
];

export function computePointsForAttempt(accuracyPercent: number, flaggedCount: number): number {
  const clamped = Math.max(0, Math.min(100, Math.round(accuracyPercent)));
  const base = 20;
  const accuracyBonus = Math.round(clamped * 0.8); // 0 to 80
  const perfectBonus = flaggedCount === 0 && clamped >= 95 ? 15 : 0;
  return base + accuracyBonus + perfectBonus; // always 20..115
}

export function getLevelForPoints(points: number): CandidateLevel {
  let current: CandidateLevel = 'Newcomer';
  for (const tier of LEVEL_TIERS) {
    if (points >= tier.minPoints) {
      current = tier.level;
    }
  }
  return current;
}

export function getNextLevel(points: number): { level: CandidateLevel; minPoints: number } | null {
  for (const tier of LEVEL_TIERS) {
    if (points < tier.minPoints) {
      return tier;
    }
  }
  return null;
}

export function getLevelProgressPercent(points: number): number {
  const next = getNextLevel(points);
  if (!next) return 100;
  let currentMin = 0;
  for (const tier of LEVEL_TIERS) {
    if (points >= tier.minPoints) currentMin = tier.minPoints;
  }
  const span = Math.max(1, next.minPoints - currentMin);
  return Math.max(0, Math.min(100, Math.round(((points - currentMin) / span) * 100)));
}

function sanitizeDisplayName(raw: string, fallback: string): string {
  const clean = (raw || '').trim().slice(0, 60);
  return clean || fallback;
}

function parseEntry(docId: string, data: Record<string, unknown>): LeaderboardEntry {
  const updatedVal = data.updatedAt;
  const updatedAt =
    updatedVal instanceof Timestamp
      ? updatedVal.toDate().toISOString()
      : typeof updatedVal === 'string'
      ? updatedVal
      : new Date().toISOString();

  const points = Math.max(0, Math.round(Number(data.points) || 0));
  const rawLevel = String(data.level || '');
  const validLevel = LEVEL_TIERS.some((t) => t.level === rawLevel)
    ? (rawLevel as CandidateLevel)
    : getLevelForPoints(points);

  return {
    userId: String(data.userId || docId),
    candidateId: String(data.candidateId || ''),
    displayName: String(data.displayName || data.candidateId || 'Candidate'),
    points,
    attemptsCount: Math.max(0, Math.round(Number(data.attemptsCount) || 0)),
    totalAccuracySum: Math.max(0, Math.round(Number(data.totalAccuracySum) || 0)),
    avgAccuracy: Math.max(0, Math.min(100, Math.round(Number(data.avgAccuracy) || 0))),
    clearCount: Math.max(0, Math.round(Number(data.clearCount) || 0)),
    bestAccuracy: Math.max(0, Math.min(100, Math.round(Number(data.bestAccuracy) || 0))),
    level: validLevel,
    updatedAt,
  };
}

function computeAggregatesFromHistory(history: PracticeHistoryEntry[]) {
  const bounded = history.slice(0, 50);
  let points = 0;
  let totalAccuracySum = 0;
  let clearCount = 0;
  let bestAccuracy = 0;

  for (const item of bounded) {
    const acc = Math.max(0, Math.min(100, Math.round(item.analysis.accuracyPercent)));
    const flagged = item.analysis.words.filter((w) => w.status !== 'correct').length;
    points += computePointsForAttempt(acc, flagged);
    totalAccuracySum += acc;
    if (flagged === 0) clearCount += 1;
    if (acc > bestAccuracy) bestAccuracy = acc;
  }

  const attemptsCount = bounded.length;
  const avgAccuracy = attemptsCount > 0 ? Math.round(totalAccuracySum / attemptsCount) : 0;

  return {
    points,
    attemptsCount,
    totalAccuracySum,
    avgAccuracy,
    clearCount,
    bestAccuracy,
    level: getLevelForPoints(points),
  };
}

export async function ensureLeaderboardEntry(
  uid: string,
  candidateId: string,
  displayName: string,
  existingHistory: PracticeHistoryEntry[] = []
): Promise<LeaderboardEntry> {
  const path = `leaderboard/${uid}`;
  try {
    const ref = doc(db, 'leaderboard', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return parseEntry(snap.id, snap.data() as Record<string, unknown>);
    }

    const cleanName = sanitizeDisplayName(displayName, candidateId);
    const stats = computeAggregatesFromHistory(existingHistory);

    await setDoc(ref, {
      userId: uid,
      candidateId,
      displayName: cleanName,
      ...stats,
      updatedAt: serverTimestamp(),
    });

    return {
      userId: uid,
      candidateId,
      displayName: cleanName,
      ...stats,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function recordLeaderboardAttempt(
  uid: string,
  candidateId: string,
  displayName: string,
  accuracyPercent: number,
  flaggedCount: number
): Promise<void> {
  const path = `leaderboard/${uid}`;
  const clampedAcc = Math.max(0, Math.min(100, Math.round(accuracyPercent)));
  const earnedPoints = computePointsForAttempt(clampedAcc, flaggedCount);
  const isClear = flaggedCount === 0 ? 1 : 0;
  const cleanName = sanitizeDisplayName(displayName, candidateId);

  try {
    const ref = doc(db, 'leaderboard', uid);
    const snap = await getDoc(ref);

    if (!snap.exists()) {
      await setDoc(ref, {
        userId: uid,
        candidateId,
        displayName: cleanName,
        points: earnedPoints,
        attemptsCount: 1,
        totalAccuracySum: clampedAcc,
        avgAccuracy: clampedAcc,
        clearCount: isClear,
        bestAccuracy: clampedAcc,
        level: getLevelForPoints(earnedPoints),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const current = parseEntry(snap.id, snap.data() as Record<string, unknown>);
    const nextPoints = Math.min(1000000, current.points + earnedPoints);
    const nextAttempts = Math.min(10000, current.attemptsCount + 1);
    const nextAccSum = Math.min(1000000, current.totalAccuracySum + clampedAcc);
    const nextAvgAcc = Math.max(0, Math.min(100, Math.round(nextAccSum / nextAttempts)));
    const nextClearCount = Math.min(10000, current.clearCount + isClear);
    const nextBestAcc = Math.max(current.bestAccuracy, clampedAcc);

    await updateDoc(ref, {
      displayName: cleanName,
      points: nextPoints,
      attemptsCount: nextAttempts,
      totalAccuracySum: nextAccSum,
      avgAccuracy: nextAvgAcc,
      clearCount: nextClearCount,
      bestAccuracy: nextBestAcc,
      level: getLevelForPoints(nextPoints),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resetLeaderboardEntry(uid: string): Promise<void> {
  const path = `leaderboard/${uid}`;
  try {
    const ref = doc(db, 'leaderboard', uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;

    await updateDoc(ref, {
      points: 0,
      attemptsCount: 0,
      totalAccuracySum: 0,
      avgAccuracy: 0,
      clearCount: 0,
      bestAccuracy: 0,
      level: 'Newcomer',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadLeaderboard(): Promise<LeaderboardEntry[]> {
  const path = 'leaderboard';
  try {
    const q = query(
      collection(db, 'leaderboard'),
      where('points', '>=', 0),
      limit(100)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map((docSnap) =>
      parseEntry(docSnap.id, docSnap.data() as Record<string, unknown>)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
