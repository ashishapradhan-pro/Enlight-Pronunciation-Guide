import type { PracticeSentence, SentenceCategory, SoundGuideItem } from '../types';

export const SENTENCE_CATEGORIES: SentenceCategory[] = [
  'TH Sounds',
  'R & L',
  'Silent Letters',
  'Vowel Contrast',
  'Everyday Speech',
  'Science & Study',
];

export const PRACTICE_SENTENCES: PracticeSentence[] = [
  // TH Sounds
  {
    id: 'th-1',
    text: 'I thought the weather would be warmer on Thursday.',
    category: 'TH Sounds',
    difficulty: 'Easy',
    focusNote: 'Place your tongue tip gently between your teeth for "thought", "the", "weather", and "Thursday".',
    focusWords: ['thought', 'the', 'weather', 'Thursday'],
  },
  {
    id: 'th-2',
    text: 'Three athletes breathed deeply together through the finish line.',
    category: 'TH Sounds',
    difficulty: 'Moderate',
    focusNote: 'Switch smoothly between soft air ("three", "through") and voiced buzz ("breathed", "together").',
    focusWords: ['Three', 'athletes', 'breathed', 'together', 'through'],
  },
  {
    id: 'th-3',
    text: 'Both brothers thanked their math teacher for the thorough review.',
    category: 'TH Sounds',
    difficulty: 'Challenge',
    focusNote: 'Keep the final "th" clear in "both", "math", and "with" instead of turning it into a "t" or "f".',
    focusWords: ['Both', 'brothers', 'thanked', 'math', 'thorough'],
  },

  // R & L
  {
    id: 'rl-1',
    text: 'Please read the blue label carefully before closing the library.',
    category: 'R & L',
    difficulty: 'Easy',
    focusNote: 'Tap the ridge behind your top teeth for "L", and curl your tongue slightly back without touching for "R".',
    focusWords: ['read', 'blue', 'label', 'carefully', 'library'],
  },
  {
    id: 'rl-2',
    text: 'The bright lantern lit the narrow trail around the lake.',
    category: 'R & L',
    difficulty: 'Moderate',
    focusNote: 'Notice the sharp contrast between starting "L" in "lantern", "lit", "lake" and "R" in "bright", "narrow", "trail".',
    focusWords: ['bright', 'lantern', 'narrow', 'trail', 'around', 'lake'],
  },
  {
    id: 'rl-3',
    text: 'Several reliable volunteers collected glass bottles along the river.',
    category: 'R & L',
    difficulty: 'Challenge',
    focusNote: 'Slow down slightly around "reliable" and "several" so both the R and L sounds stay distinct.',
    focusWords: ['Several', 'reliable', 'volunteers', 'collected', 'river'],
  },

  // Silent Letters
  {
    id: 'sl-1',
    text: 'The honest knight knew where to climb for a quiet view.',
    category: 'Silent Letters',
    difficulty: 'Easy',
    focusNote: 'Skip the silent H in "honest", the K in "knight" and "knew", and the B in "climb".',
    focusWords: ['honest', 'knight', 'knew', 'climb'],
  },
  {
    id: 'sl-2',
    text: 'She had no doubt that the answer was written on Wednesday.',
    category: 'Silent Letters',
    difficulty: 'Moderate',
    focusNote: 'Keep B silent in "doubt", W silent in "answer" and "written", and D silent in "Wednesday".',
    focusWords: ['doubt', 'answer', 'written', 'Wednesday'],
  },
  {
    id: 'sl-3',
    text: 'Our calm colleague listened carefully while we unpacked the subtle clue.',
    category: 'Silent Letters',
    difficulty: 'Challenge',
    focusNote: 'Do not pronounce the L in "calm", T in "listened", or B in "subtle".',
    focusWords: ['calm', 'colleague', 'listened', 'subtle'],
  },

  // Vowel Contrast
  {
    id: 'vc-1',
    text: 'We saw a big ship leave the harbor with white sheep.',
    category: 'Vowel Contrast',
    difficulty: 'Easy',
    focusNote: 'Keep "ship" short and relaxed, and stretch "leave" and "sheep" with a slight smile.',
    focusWords: ['ship', 'leave', 'with', 'sheep'],
  },
  {
    id: 'vc-2',
    text: 'Wait until the rain fades before taking the main train.',
    category: 'Vowel Contrast',
    difficulty: 'Moderate',
    focusNote: 'Glide smoothly through the long A vowel in "wait", "rain", "fades", "main", and "train".',
    focusWords: ['Wait', 'rain', 'fades', 'main', 'train'],
  },
  {
    id: 'vc-3',
    text: 'The full pool looked cool in the afternoon heat.',
    category: 'Vowel Contrast',
    difficulty: 'Challenge',
    focusNote: 'Keep lips loosely rounded for "full" and "looked", then tighten and stretch them for "pool" and "cool".',
    focusWords: ['full', 'pool', 'looked', 'cool', 'heat'],
  },

  // Everyday Speech
  {
    id: 'ev-1',
    text: 'Could you share a comfortable chair near the window?',
    category: 'Everyday Speech',
    difficulty: 'Easy',
    focusNote: 'Say "comfortable" in three relaxed beats (KUHM-fer-tuh-bul) and keep the L in "could" silent.',
    focusWords: ['Could', 'comfortable', 'chair', 'window'],
  },
  {
    id: 'ev-2',
    text: 'I usually walk to school on February mornings.',
    category: 'Everyday Speech',
    difficulty: 'Moderate',
    focusNote: 'Watch the soft "zh" sound inside "usually" and keep the L silent in "walk".',
    focusWords: ['usually', 'walk', 'school', 'February'],
  },
  {
    id: 'ev-3',
    text: 'We finished our group project earlier than everyone expected.',
    category: 'Everyday Speech',
    difficulty: 'Challenge',
    focusNote: 'Sound out the final "-ed" clearly: soft "t" in "finished" and extra syllable "-id" in "expected".',
    focusWords: ['finished', 'project', 'earlier', 'expected'],
  },

  // Science & Study
  {
    id: 'sc-1',
    text: 'Plants turn sunlight into energy through a simple process.',
    category: 'Science & Study',
    difficulty: 'Easy',
    focusNote: 'Stress the first syllable in "sunlight", "energy", and "simple" so the sentence flows naturally.',
    focusWords: ['energy', 'through', 'process'],
  },
  {
    id: 'sc-2',
    text: 'Temperature changes quickly when warm air rises in the atmosphere.',
    category: 'Science & Study',
    difficulty: 'Moderate',
    focusNote: 'Drop the middle syllable lightly in "temperature" (TEM-pruh-cher) and keep "atmosphere" crisp.',
    focusWords: ['Temperature', 'quickly', 'rises', 'atmosphere'],
  },
  {
    id: 'sc-3',
    text: 'Scientists measure the exact wavelength of each visible light beam.',
    category: 'Science & Study',
    difficulty: 'Challenge',
    focusNote: 'Watch the consonant cluster in "exact" and "wavelength", and the "zh" sound in "measure".',
    focusWords: ['Scientists', 'measure', 'exact', 'wavelength', 'visible'],
  },
];

export const SOUND_GUIDE_ITEMS: SoundGuideItem[] = [
  {
    id: 'guide-th',
    title: 'Soft & Voiced TH',
    pattern: 'th  ·  /θ/  /ð/',
    mouthTip: 'Rest the tip of your tongue lightly between your front teeth and blow steady air out. Add a gentle buzz in your throat for words like "the" and "this".',
    contrastPair: 'think vs. sink  ·  they vs. day',
    examples: ['thought', 'weather', 'three', 'together'],
    sampleSentenceId: 'th-1',
    category: 'TH Sounds',
  },
  {
    id: 'guide-rl',
    title: 'R versus L',
    pattern: 'r / l  ·  /ɹ/  /l/',
    mouthTip: 'For L, press your tongue tip firmly on the bumpy ridge behind your top teeth. For R, pull your tongue slightly back and let it float without touching the roof.',
    contrastPair: 'light vs. right  ·  glass vs. grass',
    examples: ['library', 'lantern', 'reliable', 'trail'],
    sampleSentenceId: 'rl-1',
    category: 'R & L',
  },
  {
    id: 'guide-silent',
    title: 'Silent Letters',
    pattern: 'kn / wr / bt / mb',
    mouthTip: 'Many English spellings preserve older letters that are completely quiet today. Trust the spoken rhythm instead of reading every printed letter aloud.',
    contrastPair: 'climb (no b)  ·  doubt (no b)',
    examples: ['honest', 'knight', 'Wednesday', 'subtle'],
    sampleSentenceId: 'sl-1',
    category: 'Silent Letters',
  },
  {
    id: 'guide-vowels',
    title: 'Short vs. Long Vowels',
    pattern: 'ɪ / iː  ·  ʊ / uː',
    mouthTip: 'Short vowels are relaxed and quick ("ship", "full"). Long vowels hold slightly longer with firmer lips or a wider smile ("sheep", "pool").',
    contrastPair: 'ship vs. sheep  ·  full vs. pool',
    examples: ['leave', 'sheep', 'looked', 'cool'],
    sampleSentenceId: 'vc-1',
    category: 'Vowel Contrast',
  },
  {
    id: 'guide-ed',
    title: 'Past-Tense -ED Endings',
    pattern: '-ed  ·  /t/  /d/  /ɪd/',
    mouthTip: 'Only add an extra syllable ("-id") after T or D sounds ("expected"). After quiet consonants like SH or K, use a crisp soft T ("finished").',
    contrastPair: 'finished (/t/)  ·  expected (/ɪd/)',
    examples: ['finished', 'breathed', 'collected', 'expected'],
    sampleSentenceId: 'ev-3',
    category: 'Everyday Speech',
  },
  {
    id: 'guide-stress',
    title: 'Word Stress & Reduction',
    pattern: 'STRESS · un-stress',
    mouthTip: 'Make the main syllable slightly louder, longer, and clearer while letting smaller unstressed vowels soften to a relaxed "uh" sound.',
    contrastPair: 'COM-fort-ble  ·  TEM-pruh-cher',
    examples: ['comfortable', 'usually', 'temperature', 'measure'],
    sampleSentenceId: 'ev-1',
    category: 'Everyday Speech',
  },
];

export function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}
