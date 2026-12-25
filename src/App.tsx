import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { FileUp, ImagePlus, Loader2, Plus } from 'lucide-react';
import type {
  AppView,
  CustomPdfDeck,
  LeaderboardEntry,
  PracticeHistoryEntry,
  PracticeSentence,
  PronunciationAnalysis,
} from './types';
import { PRACTICE_SENTENCES } from './data/sentences';
import { fetchReferenceAudioUrl } from './utils/audio';
import { auth, testConnection } from './lib/firebase';
import { emailToCandidateId, sanitizeCandidateIdFromEmail } from './lib/candidateAuth';
import {
  clearCandidateHistory,
  getCandidateProfile,
  loadCandidateHistory,
  saveCandidateAttempt,
  type CandidateProfileData,
} from './lib/historyStore';
import {
  ensureLeaderboardEntry,
  loadLeaderboard,
  recordLeaderboardAttempt,
  resetLeaderboardEntry,
} from './lib/leaderboardStore';
import AuthScreen from './components/AuthScreen';
import PracticeStage from './components/PracticeStage';
import type { CustomInputMode } from './components/CustomInputPanel';
import LibraryView from './components/LibraryView';
import SoundGuideView from './components/SoundGuideView';
import LeaderboardView from './components/LeaderboardView';
import HistoryView from './components/HistoryView';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [candidateProfile, setCandidateProfile] = useState<CandidateProfileData | null>(null);

  const [activeView, setActiveView] = useState<AppView>('practice');
  const [sentenceIndex, setSentenceIndex] = useState(0);
  const [customSentence, setCustomSentence] = useState<PracticeSentence | null>(null);
  const [pdfDeck, setPdfDeck] = useState<CustomPdfDeck | null>(null);
  const [pdfSentenceIndex, setPdfSentenceIndex] = useState(0);
  const [customEditorOpen, setCustomEditorOpen] = useState(false);
  const [customEditorMode, setCustomEditorMode] = useState<CustomInputMode>('text');

  const [history, setHistory] = useState<PracticeHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyClearing, setHistoryClearing] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);

  const [activeAudioKey, setActiveAudioKey] = useState<string | null>(null);
  const [loadingAudioKey, setLoadingAudioKey] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const currentSentence =
    customSentence ??
    (pdfDeck ? pdfDeck.sentences[pdfSentenceIndex] ?? pdfDeck.sentences[0] : PRACTICE_SENTENCES[sentenceIndex]);
  const activeIndex = pdfDeck && !customSentence ? pdfSentenceIndex : sentenceIndex;
  const activeTotal = pdfDeck && !customSentence ? pdfDeck.sentences.length : PRACTICE_SENTENCES.length;

  // Run Firestore connection validation once on boot
  useEffect(() => {
    void testConnection();
  }, []);

  // Subscribe to Firebase Auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        setCandidateProfile(null);
        setHistory([]);
        setHistoryError(null);
        setHistoryLoading(false);
        setLeaderboard([]);
        setLeaderboardError(null);
        setLeaderboardLoading(false);
        setActiveView('practice');
        setCustomSentence(null);
        setPdfDeck((prev) => {
          if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
          return null;
        });
        setPdfSentenceIndex(0);
        setCustomEditorOpen(false);
        setCustomEditorMode('text');
      }
    });
    return unsubscribe;
  }, []);

  // Load candidate profile and isolated private history whenever the signed-in UID changes
  const uid = firebaseUser?.uid ?? null;
  useEffect(() => {
    if (!authReady || !uid) return;

    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    setHistory([]);

    const hydrateCandidate = async () => {
      try {
        const [profile, entries] = await Promise.all([
          getCandidateProfile(uid),
          loadCandidateHistory(uid),
        ]);
        if (cancelled) return;

        const fallbackId = sanitizeCandidateIdFromEmail(auth.currentUser?.email, uid);
        const resolvedProfile: CandidateProfileData = profile ?? {
          userId: uid,
          candidateId: fallbackId,
          displayName: (auth.currentUser?.displayName || fallbackId).slice(0, 60),
        };
        setCandidateProfile(resolvedProfile);
        setHistory(entries);

        // Ensure candidate has an up-to-date leaderboard entry (backfills existing accounts)
        void ensureLeaderboardEntry(
          uid,
          resolvedProfile.candidateId,
          resolvedProfile.displayName,
          entries
        ).catch((err) => {
          console.error('Could not sync leaderboard entry:', err);
        });
      } catch (err) {
        if (cancelled) return;
        console.error('Failed to load candidate data:', err);
        setHistoryError(
          'Could not load your saved history right now. Please refresh or try again shortly.'
        );
      } finally {
        if (!cancelled) {
          setHistoryLoading(false);
        }
      }
    };

    void hydrateCandidate();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid]);

  const refreshLeaderboard = useCallback(async () => {
    if (!uid) return;
    setLeaderboardLoading(true);
    setLeaderboardError(null);
    try {
      const entries = await loadLeaderboard();
      setLeaderboard(entries);
    } catch (err) {
      console.error('Failed to load leaderboard:', err);
      setLeaderboardError('Could not load the leaderboard right now. Please try refreshing.');
    } finally {
      setLeaderboardLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    if (activeView === 'ranks' && uid) {
      void refreshLeaderboard();
    }
  }, [activeView, uid, refreshLeaderboard]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const stopActiveAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setActiveAudioKey(null);
  }, []);

  const handlePlayReference = useCallback(
    async (text: string, slow: boolean, keyId: string) => {
      setAudioError(null);

      if (activeAudioKey === keyId && audioRef.current) {
        stopActiveAudio();
        return;
      }

      stopActiveAudio();
      setLoadingAudioKey(keyId);

      try {
        const dataUrl = await fetchReferenceAudioUrl(text, slow);
        const audio = new Audio(dataUrl);
        audio.preservesPitch = true;
        audio.playbackRate = slow ? 0.78 : 1;
        audioRef.current = audio;
        setLoadingAudioKey(null);
        setActiveAudioKey(keyId);

        audio.onended = () => {
          if (audioRef.current === audio) {
            setActiveAudioKey(null);
            audioRef.current = null;
          }
        };
        audio.onerror = () => {
          if (audioRef.current === audio) {
            setActiveAudioKey(null);
            audioRef.current = null;
          }
          setAudioError('Could not play the audio clip. Please try again.');
        };

        await audio.play();
      } catch (err) {
        setLoadingAudioKey(null);
        setActiveAudioKey(null);
        setAudioError(
          err instanceof Error ? err.message : 'Could not load reference pronunciation.'
        );
      }
    },
    [activeAudioKey, stopActiveAudio]
  );

  const handleSignOut = async () => {
    stopActiveAudio();
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const handlePrevSentence = () => {
    stopActiveAudio();
    setCustomSentence(null);
    if (pdfDeck) {
      setPdfSentenceIndex((prev) => (prev - 1 + pdfDeck.sentences.length) % pdfDeck.sentences.length);
      return;
    }
    setSentenceIndex((prev) => (prev - 1 + PRACTICE_SENTENCES.length) % PRACTICE_SENTENCES.length);
  };

  const handleNextSentence = () => {
    stopActiveAudio();
    setCustomSentence(null);
    if (pdfDeck) {
      setPdfSentenceIndex((prev) => (prev + 1) % pdfDeck.sentences.length);
      return;
    }
    setSentenceIndex((prev) => (prev + 1) % PRACTICE_SENTENCES.length);
  };

  const clearActiveDeck = useCallback(() => {
    setPdfDeck((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    setPdfSentenceIndex(0);
  }, []);

  const handleSelectSentence = (sentence: PracticeSentence) => {
    stopActiveAudio();
    const idx = PRACTICE_SENTENCES.findIndex((s) => s.id === sentence.id);
    if (idx >= 0) {
      clearActiveDeck();
      setCustomSentence(null);
      setSentenceIndex(idx);
    } else {
      setCustomSentence(sentence);
    }
    setCustomEditorOpen(false);
    setActiveView('practice');
  };

  const handlePracticeSampleById = (sentenceId: string) => {
    const match = PRACTICE_SENTENCES.find((s) => s.id === sentenceId);
    if (match) {
      handleSelectSentence(match);
    }
  };

  const handleSubmitCustomSentence = (text: string) => {
    stopActiveAudio();
    clearActiveDeck();
    setCustomSentence({
      id: `custom-${Date.now()}`,
      text,
      category: 'Everyday Speech',
      difficulty:
        text.split(/\s+/).length > 11
          ? 'Challenge'
          : text.split(/\s+/).length > 7
          ? 'Moderate'
          : 'Easy',
      focusNote: 'Read this sentence at a calm, steady pace and press Stop & Check when you finish.',
      focusWords: [],
      isCustom: true,
    });
    setActiveView('practice');
  };

  const handleLoadPdfDeck = (deck: CustomPdfDeck, startIndex = 0) => {
    stopActiveAudio();
    setCustomSentence(null);
    setPdfDeck((prev) => {
      if (prev?.previewUrl && prev.previewUrl !== deck.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      return deck;
    });
    setPdfSentenceIndex(Math.max(0, Math.min(deck.sentences.length - 1, startIndex)));
    setActiveView('practice');
  };

  const handleExitPdfDeck = () => {
    stopActiveAudio();
    clearActiveDeck();
    setCustomSentence(null);
  };

  const handleAnalysisComplete = async (
    sentence: PracticeSentence,
    analysis: PronunciationAnalysis
  ) => {
    if (!uid) return;
    setHistoryError(null);
    try {
      const savedEntry = await saveCandidateAttempt(uid, sentence, analysis);
      setHistory((prev) => [savedEntry, ...prev].slice(0, 50));

      const flaggedCount = savedEntry.analysis.words.filter((w) => w.status !== 'correct').length;
      const resolvedId = candidateProfile?.candidateId || emailToCandidateId(firebaseUser?.email);
      const resolvedName = candidateProfile?.displayName || resolvedId;

      try {
        await recordLeaderboardAttempt(
          uid,
          resolvedId,
          resolvedName,
          savedEntry.analysis.accuracyPercent,
          flaggedCount
        );
      } catch (lbErr) {
        console.error('Could not update leaderboard points:', lbErr);
      }
    } catch (err) {
      console.error('Could not save attempt:', err);
      setHistoryError(
        'Your feedback is shown, though we could not save this attempt to your history.'
      );
    }
  };

  const handleClearHistory = async () => {
    if (!uid) return;
    setHistoryClearing(true);
    setHistoryError(null);
    try {
      await clearCandidateHistory(uid);
      setHistory([]);
      await resetLeaderboardEntry(uid).catch((lbErr) => {
        console.error('Could not reset leaderboard entry:', lbErr);
      });
    } catch (err) {
      console.error('Could not clear history:', err);
      setHistoryError('Could not clear your practice history right now. Please try again.');
    } finally {
      setHistoryClearing(false);
    }
  };

  const handleRetryFromHistory = (entry: PracticeHistoryEntry) => {
    const existing = PRACTICE_SENTENCES.find((s) => s.id === entry.sentenceId);
    if (existing) {
      handleSelectSentence(existing);
    } else {
      handleSubmitCustomSentence(entry.targetSentence);
    }
  };

  const handleOpenCustomEditor = (mode: CustomInputMode = 'text') => {
    setActiveView('practice');
    setCustomEditorMode(mode);
    setCustomEditorOpen(true);
  };

  // Auth Readiness Gate
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F8FA] text-[#475569] flex items-center justify-center gap-2.5 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        <span>Loading Enlight Pronunciation Guide...</span>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <AuthScreen
        onAuthenticated={(profile) => {
          setCandidateProfile(profile);
        }}
      />
    );
  }

  const candidateId = candidateProfile?.candidateId || emailToCandidateId(firebaseUser.email);
  const candidateLabel =
    candidateProfile?.displayName && candidateProfile.displayName !== candidateId
      ? `${candidateProfile.displayName} (${candidateId})`
      : candidateId;

  const navItems: { id: AppView; label: string }[] = [
    { id: 'practice', label: 'Practice' },
    { id: 'library', label: 'Library' },
    { id: 'guide', label: 'Sound Guide' },
    { id: 'ranks', label: 'Ranks' },
    { id: 'history', label: 'History' },
  ];

  return (
    <div className="min-h-screen bg-[#F6F8FA] text-[#0F172A] flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="bg-white/95 backdrop-blur-sm border-b border-[#E2E8F0] sticky top-0 z-20">
        <div className="max-w-[1160px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-3 sm:gap-8">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveView('practice')}
            className="inline-flex items-center gap-2.5 font-display text-base sm:text-xl font-semibold tracking-[-0.02em] text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/assets/aistudio/ENLIGHT_logo_500_X_500_c36d7e1c.png"
              alt="Enlight logo"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-contain shrink-0"
            />
            <span>Enlight Pronunciation Guide</span>
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {navItems.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                    isActive
                      ? 'text-[#0F172A] border-[#1D4ED8]'
                      : 'text-[#475569] border-transparent hover:text-[#0F172A]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action */}
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="px-3 sm:px-4 py-2 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#0F172A] text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Log Out
          </button>
        </div>

        {/* Compact mobile nav row */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-[#F1F5F9] px-4 flex items-center gap-5 overflow-x-auto text-xs font-medium"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`py-2.5 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  isActive
                    ? 'text-[#0F172A] border-[#1D4ED8]'
                    : 'text-[#64748B] border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1160px] w-full mx-auto px-5 sm:px-8 py-6 sm:py-8">
        {/* Quiet workspace bar with signed-in candidate identity & Custom Sentence action */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6 text-xs sm:text-sm text-[#475569]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="truncate">
              Signed in as <span className="font-semibold text-[#0F172A]">{candidateLabel}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => handleOpenCustomEditor('image')}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#334155] hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ImagePlus className="w-4 h-4" aria-hidden="true" />
              <span>Upload Image</span>
            </button>

            <button
              type="button"
              onClick={() => handleOpenCustomEditor('pdf')}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#334155] hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileUp className="w-4 h-4" aria-hidden="true" />
              <span>Upload PDF</span>
            </button>

            <button
              type="button"
              onClick={() => handleOpenCustomEditor('text')}
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#1D4ED8] hover:text-[#1E40AF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Custom Sentence</span>
            </button>
          </div>
        </div>

        {activeView === 'practice' && (
          <PracticeStage
            sentence={currentSentence}
            sentenceIndex={activeIndex}
            totalSentences={activeTotal}
            customEditorOpen={customEditorOpen}
            customEditorMode={customEditorMode}
            onCloseCustomEditor={() => setCustomEditorOpen(false)}
            onSubmitCustomSentence={handleSubmitCustomSentence}
            pdfDeck={pdfDeck}
            onLoadPdfDeck={handleLoadPdfDeck}
            onSelectPdfIndex={(index) => {
              stopActiveAudio();
              setCustomSentence(null);
              setPdfSentenceIndex(index);
            }}
            onExitPdfDeck={handleExitPdfDeck}
            onPrevSentence={handlePrevSentence}
            onNextSentence={handleNextSentence}
            onAnalysisComplete={(sentence, analysis) => {
              void handleAnalysisComplete(sentence, analysis);
            }}
            onPlayReference={handlePlayReference}
            activeAudioKey={activeAudioKey}
            loadingAudioKey={loadingAudioKey}
            audioError={audioError}
            onClearAudioError={() => setAudioError(null)}
          />
        )}

        {activeView === 'library' && (
          <LibraryView
            sentences={PRACTICE_SENTENCES}
            activeSentenceId={currentSentence.id}
            onSelectSentence={handleSelectSentence}
            onPlayReference={handlePlayReference}
            activeAudioKey={activeAudioKey}
            loadingAudioKey={loadingAudioKey}
          />
        )}

        {activeView === 'guide' && (
          <SoundGuideView
            onPracticeSample={handlePracticeSampleById}
            onPlayReference={handlePlayReference}
            activeAudioKey={activeAudioKey}
            loadingAudioKey={loadingAudioKey}
          />
        )}

        {activeView === 'ranks' && (
          <LeaderboardView
            entries={leaderboard}
            currentUserId={uid || ''}
            loading={leaderboardLoading}
            errorMessage={leaderboardError}
            onRefresh={() => {
              void refreshLeaderboard();
            }}
            onGoToPractice={() => setActiveView('practice')}
          />
        )}

        {activeView === 'history' && (
          <HistoryView
            candidateLabel={candidateLabel}
            entries={history}
            loading={historyLoading}
            clearing={historyClearing}
            errorMessage={historyError}
            onRetrySentence={handleRetryFromHistory}
            onClearHistory={() => {
              void handleClearHistory();
            }}
            onGoToPractice={() => setActiveView('practice')}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[#E2E8F0] bg-white">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#64748B]">
          <span>Enlight Pronunciation Guide — Speak clearly, one sentence at a time.</span>
          <span>Each candidate&apos;s practice history is saved privately to their account.</span>
        </div>
      </footer>
    </div>
  );
}
