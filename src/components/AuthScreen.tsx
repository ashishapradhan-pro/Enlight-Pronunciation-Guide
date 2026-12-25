import { useState } from 'react';
import { AlertTriangle, Eye, EyeOff, ExternalLink, Loader2 } from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  candidateIdToEmail,
  FIREBASE_CONSOLE_AUTH_URL,
  mapAuthError,
  normalizeCandidateId,
  sanitizeCandidateIdFromEmail,
  validateCandidateId,
} from '../lib/candidateAuth';
import {
  createCandidateProfile,
  getCandidateProfile,
  type CandidateProfileData,
} from '../lib/historyStore';

interface AuthScreenProps {
  onAuthenticated: (profile: CandidateProfileData) => void;
}

export default function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [userId, setUserId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [needsProviderSetup, setNeedsProviderSetup] = useState(false);

  const switchMode = (nextMode: 'login' | 'signup') => {
    setMode(nextMode);
    setErrorMessage(null);
    setNeedsProviderSetup(false);
    setPassword('');
    setConfirmPassword('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setNeedsProviderSetup(false);

    const idError = validateCandidateId(userId);
    if (idError) {
      setErrorMessage(idError);
      return;
    }

    if (password.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }

    if (mode === 'signup' && password !== confirmPassword) {
      setErrorMessage('Passwords do not match. Please re-enter them.');
      return;
    }

    const normalizedId = normalizeCandidateId(userId);
    const email = candidateIdToEmail(normalizedId);

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        const cleanName = displayName.trim().slice(0, 60) || normalizedId;
        await updateProfile(cred.user, { displayName: cleanName }).catch(() => undefined);
        const profile = await createCandidateProfile(cred.user.uid, normalizedId, cleanName);
        onAuthenticated(profile);
      } else {
        await signInWithEmailAndPassword(auth, email, password);
        // App's onAuthStateChanged listener loads the candidate's profile and private history
      }
    } catch (err) {
      const display = mapAuthError(err);
      if (!display.silent) {
        setErrorMessage(display.message);
        setNeedsProviderSetup(Boolean(display.needsProviderSetup));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMessage(null);
    setNeedsProviderSetup(false);
    setGoogleSubmitting(true);

    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);

      const existing = await getCandidateProfile(cred.user.uid).catch(() => null);
      if (existing) {
        onAuthenticated(existing);
        return;
      }

      const derivedId = sanitizeCandidateIdFromEmail(cred.user.email, cred.user.uid);
      const cleanName = (cred.user.displayName || derivedId).trim().slice(0, 60) || derivedId;
      const profile = await createCandidateProfile(cred.user.uid, derivedId, cleanName);
      onAuthenticated(profile);
    } catch (err) {
      const display = mapAuthError(err);
      if (!display.silent) {
        setErrorMessage(display.message);
        setNeedsProviderSetup(Boolean(display.needsProviderSetup));
      }
    } finally {
      setGoogleSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FA] text-[#0F172A] flex flex-col">
      <header className="bg-white/95 border-b border-[#E2E8F0]">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <span className="inline-flex items-center gap-2.5 font-display text-base sm:text-xl font-semibold tracking-[-0.02em] text-[#0F172A] whitespace-nowrap shrink-0">
            <img
              src="/assets/aistudio/ENLIGHT_logo_500_X_500_c36d7e1c.png"
              alt="Enlight logo"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-contain shrink-0"
            />
            <span>Enlight Pronunciation Guide</span>
          </span>
          <span className="text-xs font-medium text-[#64748B] whitespace-nowrap">
            Candidate Portal
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-5 py-10 sm:py-16">
        <div className="w-full max-w-[960px] grid grid-cols-1 md:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-10 lg:gap-14 items-center">
          {/* Left editorial introduction */}
          <div className="space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-medium text-[#475569]">
                Speaking Practice · Private History
              </p>
              <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.6rem] leading-[1.18] tracking-[-0.02em] text-[#0F172A] text-balance">
                Clearer speech, tracked for every candidate.
              </h1>
              <p className="text-[15px] text-[#475569] leading-relaxed max-w-md">
                Sign in with your Google account or User ID to read sentences aloud, hear clear reference pronunciation, and review your own word-by-word coaching history.
              </p>
            </div>

            <div className="border-t border-[#E2E8F0] pt-5 space-y-3 text-sm text-[#334155]">
              <p>Each candidate gets a separate, private practice log.</p>
              <p>Switch accounts anytime without mixing up results.</p>
              <p>Instant tips for missed words, vowel contrast, and stress.</p>
            </div>
          </div>

          {/* Right Auth Form Card */}
          <section className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8">
            {/* Segmented Mode Toggle */}
            <div
              role="tablist"
              aria-label="Account access"
              className="grid grid-cols-2 gap-1 p-1 bg-[#F1F5F9] rounded-lg mb-6"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => switchMode('login')}
                className={`py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-[#0F172A] shadow-sm'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Log In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                onClick={() => switchMode('signup')}
                className={`py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'signup'
                    ? 'bg-white text-[#0F172A] shadow-sm'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                Sign Up
              </button>
            </div>

            <div className="mb-5">
              <h2 className="font-display text-2xl font-medium text-[#0F172A]">
                {mode === 'login' ? 'Welcome back' : 'Create candidate account'}
              </h2>
              <p className="text-sm text-[#64748B] mt-1">
                {mode === 'login'
                  ? 'Enter your User ID and password to open your studio.'
                  : 'Choose a unique User ID and password to save your practice privately.'}
              </p>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="mb-5 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239] space-y-2"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
                {needsProviderSetup && (
                  <a
                    href={FIREBASE_CONSOLE_AUTH_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9F1239] underline underline-offset-2 hover:text-[#881337]"
                  >
                    <span>Open Firebase Console Authentication</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="candidate-user-id"
                  className="block text-sm font-medium text-[#0F172A] mb-1.5"
                >
                  User ID
                </label>
                <input
                  id="candidate-user-id"
                  type="text"
                  autoComplete="username"
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  maxLength={32}
                  required
                  placeholder="e.g. maya.patel"
                  className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:bg-white focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
                />
                {mode === 'signup' && (
                  <p className="text-xs text-[#64748B] mt-1">
                    3–32 characters: letters, numbers, dots, underscores, or hyphens.
                  </p>
                )}
              </div>

              {mode === 'signup' && (
                <div>
                  <label
                    htmlFor="candidate-display-name"
                    className="block text-sm font-medium text-[#0F172A] mb-1.5"
                  >
                    Full name <span className="text-[#64748B] font-normal">(optional)</span>
                  </label>
                  <input
                    id="candidate-display-name"
                    type="text"
                    autoComplete="name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={60}
                    placeholder="e.g. Maya Patel"
                    className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:bg-white focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="candidate-password"
                  className="block text-sm font-medium text-[#0F172A] mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="candidate-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={6}
                    placeholder="At least 6 characters"
                    className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] pl-3.5 pr-10 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:bg-white focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] rounded cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {mode === 'signup' && (
                <div>
                  <label
                    htmlFor="candidate-confirm-password"
                    className="block text-sm font-medium text-[#0F172A] mb-1.5"
                  >
                    Confirm password
                  </label>
                  <input
                    id="candidate-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={6}
                    placeholder="Re-enter your password"
                    className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:bg-white focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || googleSubmitting}
                className="w-full mt-2 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-[#93C5FD] text-white text-sm font-semibold transition-colors cursor-pointer disabled:cursor-wait"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>{mode === 'login' ? 'Logging in...' : 'Creating account...'}</span>
                  </>
                ) : (
                  <span>{mode === 'login' ? 'Log In' : 'Create Account'}</span>
                )}
              </button>
            </form>

            <div className="my-5 flex items-center gap-3" aria-hidden="true">
              <div className="flex-1 h-px bg-[#E2E8F0]" />
              <span className="text-xs font-medium text-[#64748B] uppercase tracking-wider">
                or
              </span>
              <div className="flex-1 h-px bg-[#E2E8F0]" />
            </div>

            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={submitting || googleSubmitting}
              className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-2.5 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] disabled:opacity-60 text-[#0F172A] text-sm font-medium transition-colors cursor-pointer disabled:cursor-wait"
            >
              {googleSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#475569]" aria-hidden="true" />
                  <span>Connecting Google account...</span>
                </>
              ) : (
                <>
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3.01h3.88c2.27-2.09 3.58-5.17 3.58-8.84z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.1A12 12 0 0 0 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.29 14.29a7.2 7.2 0 0 1 0-4.58v-3.1H1.28a12 12 0 0 0 0 10.78l4.01-3.1z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4.01 3.1c.94-2.84 3.59-4.95 6.71-4.95z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </>
              )}
            </button>

            <p className="text-xs text-[#64748B] text-center mt-5">
              {mode === 'login' ? 'New candidate? ' : 'Already have a User ID? '}
              <button
                type="button"
                onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}
                className="font-semibold text-[#1D4ED8] hover:text-[#1E40AF] cursor-pointer"
              >
                {mode === 'login' ? 'Sign up' : 'Log in'}
              </button>
            </p>
          </section>
        </div>
      </main>

      <footer className="border-t border-[#E2E8F0] bg-white">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#64748B]">
          <span>Enlight Pronunciation Guide — Speak clearly, one sentence at a time.</span>
          <span>Each candidate&apos;s practice history is stored privately.</span>
        </div>
      </footer>
    </div>
  );
}
