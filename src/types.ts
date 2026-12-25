export type Difficulty = 'Easy' | 'Moderate' | 'Challenge';

export type SentenceCategory =
  | 'TH Sounds'
  | 'R & L'
  | 'Silent Letters'
  | 'Vowel Contrast'
  | 'Everyday Speech'
  | 'Science & Study';

export interface PracticeSentence {
  id: string;
  text: string;
  category: SentenceCategory;
  difficulty: Difficulty;
  focusNote: string;
  focusWords: string[];
  isCustom?: boolean;
  sourceLabel?: string;
  sourcePage?: number;
  sourceType?: 'pdf' | 'image';
}

export interface CustomPdfDeck {
  fileName: string;
  pageCount: number;
  sentences: PracticeSentence[];
  sourceType?: 'pdf' | 'image';
  previewUrl?: string;
  extractionMode?: 'text' | 'visual' | 'hybrid';
}

export type WordStatus = 'correct' | 'needs_work' | 'missed';

export interface WordFeedback {
  word: string;
  status: WordStatus;
  heardAs: string;
  simpleTip: string;
  phoneticCue: string;
  focusArea: string;
}

export type OverallStatus = 'clear' | 'almost' | 'needs_practice';

export interface PronunciationAnalysis {
  heardSentence: string;
  overallStatus: OverallStatus;
  encouragement: string;
  accuracyPercent: number;
  words: WordFeedback[];
}

export interface PracticeHistoryEntry {
  id: string;
  timestamp: string;
  sentenceId: string;
  targetSentence: string;
  category: string;
  analysis: PronunciationAnalysis;
}

export interface SoundGuideItem {
  id: string;
  title: string;
  pattern: string;
  mouthTip: string;
  contrastPair: string;
  examples: string[];
  sampleSentenceId: string;
  category: SentenceCategory;
}

export type CandidateLevel =
  | 'Newcomer'
  | 'Builder'
  | 'Operator'
  | 'Engineer'
  | 'Architect'
  | 'Founder';

export interface LeaderboardEntry {
  userId: string;
  candidateId: string;
  displayName: string;
  points: number;
  attemptsCount: number;
  totalAccuracySum: number;
  avgAccuracy: number;
  clearCount: number;
  bestAccuracy: number;
  level: CandidateLevel;
  updatedAt: string;
}

export type AppView = 'practice' | 'library' | 'guide' | 'ranks' | 'history';
