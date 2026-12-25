import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  PracticeHistoryEntry,
  PracticeSentence,
  PronunciationAnalysis,
  WordFeedback,
} from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

export interface CandidateProfileData {
  userId: string;
  candidateId: string;
  displayName: string;
}

const VALID_SENTENCE_ID = /^[a-zA-Z0-9_-]+$/;
const VALID_STATUS = new Set(['clear', 'almost', 'needs_practice']);
const VALID_WORD_STATUS = new Set(['correct', 'needs_work', 'missed']);

function truncate(value: string, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

function sanitizeSentenceId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80);
  return VALID_SENTENCE_ID.test(cleaned) && cleaned.length > 0 ? cleaned : `s-${Date.now()}`;
}

function sanitizeWord(w: WordFeedback): WordFeedback {
  const status = VALID_WORD_STATUS.has(w.status) ? w.status : 'needs_work';
  return {
    word: truncate(w.word || 'word', 80) || 'word',
    status,
    heardAs: truncate(w.heardAs || '', 100),
    simpleTip: truncate(w.simpleTip || '', 240),
    phoneticCue: truncate(w.phoneticCue || '', 120),
    focusArea: truncate(w.focusArea || '', 60),
  };
}

export async function createCandidateProfile(
  uid: string,
  candidateId: string,
  displayName: string
): Promise<CandidateProfileData> {
  const path = `users/${uid}`;
  const cleanDisplayName = truncate(displayName, 60) || candidateId;
  try {
    await setDoc(doc(db, 'users', uid), {
      userId: uid,
      candidateId,
      displayName: cleanDisplayName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      userId: uid,
      candidateId,
      displayName: cleanDisplayName,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function getCandidateProfile(uid: string): Promise<CandidateProfileData | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      userId: String(data.userId || uid),
      candidateId: String(data.candidateId || ''),
      displayName: String(data.displayName || data.candidateId || 'Candidate'),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function loadCandidateHistory(uid: string): Promise<PracticeHistoryEntry[]> {
  const path = `users/${uid}/history`;
  try {
    const q = query(
      collection(db, 'users', uid, 'history'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snapshot = await getDocs(q);
    const entries = snapshot.docs.map((docSnap) => {
      const data = docSnap.data();
      const createdAtVal = data.createdAt;
      const iso =
        createdAtVal instanceof Timestamp
          ? createdAtVal.toDate().toISOString()
          : typeof createdAtVal === 'string'
          ? createdAtVal
          : new Date().toISOString();

      const words = Array.isArray(data.words) ? (data.words as WordFeedback[]) : [];
      const overallStatus = VALID_STATUS.has(data.overallStatus)
        ? (data.overallStatus as PronunciationAnalysis['overallStatus'])
        : 'needs_practice';

      return {
        id: docSnap.id,
        timestamp: iso,
        sentenceId: String(data.sentenceId || ''),
        targetSentence: String(data.targetSentence || ''),
        category: String(data.category || 'Everyday Speech'),
        analysis: {
          heardSentence: String(data.heardSentence || ''),
          overallStatus,
          encouragement: String(data.encouragement || ''),
          accuracyPercent: Math.max(0, Math.min(100, Math.round(Number(data.accuracyPercent) || 0))),
          words,
        },
      };
    });
    return entries.sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCandidateAttempt(
  uid: string,
  sentence: PracticeSentence,
  analysis: PronunciationAnalysis
): Promise<PracticeHistoryEntry> {
  const path = `users/${uid}/history`;
  const cleanWords = analysis.words.slice(0, 60).map(sanitizeWord);
  const flaggedCount = cleanWords.filter((w) => w.status !== 'correct').length;
  const accuracyPercent = Math.max(0, Math.min(100, Math.round(analysis.accuracyPercent)));
  const overallStatus = VALID_STATUS.has(analysis.overallStatus)
    ? analysis.overallStatus
    : 'needs_practice';
  const sentenceId = sanitizeSentenceId(sentence.id);
  const targetSentence = truncate(sentence.text, 350) || 'Practice sentence';
  const categoryLabel = sentence.sourceLabel
    ? `${sentence.sourceType === 'image' ? 'Custom Image' : 'Custom PDF'} (${sentence.sourceLabel})`
    : sentence.isCustom
    ? 'Custom sentence'
    : sentence.category;
  const category = truncate(categoryLabel, 60) || 'Everyday Speech';
  const heardSentence = truncate(analysis.heardSentence, 400);
  const encouragement = truncate(analysis.encouragement, 300);

  try {
    const docRef = await addDoc(collection(db, 'users', uid, 'history'), {
      ownerId: uid,
      sentenceId,
      targetSentence,
      category,
      heardSentence,
      overallStatus,
      encouragement,
      accuracyPercent,
      flaggedCount,
      words: cleanWords,
      createdAt: serverTimestamp(),
    });

    return {
      id: docRef.id,
      timestamp: new Date().toISOString(),
      sentenceId,
      targetSentence,
      category,
      analysis: {
        heardSentence,
        overallStatus,
        encouragement,
        accuracyPercent,
        words: cleanWords,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function clearCandidateHistory(uid: string): Promise<void> {
  const path = `users/${uid}/history`;
  try {
    const q = query(
      collection(db, 'users', uid, 'history'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snapshot = await getDocs(q);
    if (snapshot.empty) return;

    const batch = writeBatch(db);
    snapshot.docs.forEach((docSnap) => {
      batch.delete(docSnap.ref);
    });
    await batch.commit();
  } catch (error) {
    if (error instanceof Error && error.message.includes('permission')) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
    try {
      const q = query(
        collection(db, 'users', uid, 'history'),
        where('ownerId', '==', uid),
        limit(50)
      );
      const snapshot = await getDocs(q);
      for (const docSnap of snapshot.docs) {
        await deleteDoc(docSnap.ref);
      }
    } catch (innerError) {
      handleFirestoreError(innerError, OperationType.DELETE, path);
    }
  }
}
