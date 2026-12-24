import firebaseConfig from '../../firebase-applet-config.json';

// Synchronized verbatim with firebase-blueprint.json & firestore.rules
export const CANDIDATE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;
export const SYNTHETIC_EMAIL_DOMAIN = 'candidates.enlight.app';

export const FIREBASE_CONSOLE_AUTH_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

export function normalizeCandidateId(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateCandidateId(raw: string): string | null {
  const normalized = normalizeCandidateId(raw);
  if (normalized.length < 3) {
    return 'User ID must be at least 3 characters.';
  }
  if (normalized.length > 32) {
    return 'User ID must be 32 characters or fewer.';
  }
  if (!CANDIDATE_ID_PATTERN.test(normalized)) {
    return 'Start with a letter or number, and use only letters, numbers, dots, underscores, or hyphens.';
  }
  return null;
}

export function candidateIdToEmail(raw: string): string {
  const normalized = normalizeCandidateId(raw);
  return `${normalized}@${SYNTHETIC_EMAIL_DOMAIN}`;
}

export function emailToCandidateId(email: string | null | undefined): string {
  if (!email) return 'candidate';
  const suffix = `@${SYNTHETIC_EMAIL_DOMAIN}`;
  if (email.toLowerCase().endsWith(suffix)) {
    return email.slice(0, -suffix.length);
  }
  return email.split('@')[0] || 'candidate';
}

export interface AuthErrorDisplay {
  message: string;
  needsProviderSetup?: boolean;
}

export function mapAuthError(err: unknown): AuthErrorDisplay {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/email-already-in-use':
      return {
        message: 'That User ID is already taken. Try logging in or pick a different User ID.',
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return {
        message: 'Incorrect User ID or password. Please check your details and try again.',
      };
    case 'auth/weak-password':
      return {
        message: 'Please choose a password with at least 6 characters.',
      };
    case 'auth/too-many-requests':
      return {
        message: 'Too many attempts. Please wait a minute before trying again.',
      };
    case 'auth/network-request-failed':
      return {
        message: 'Could not reach the login service. Please check your connection and try again.',
      };
    case 'auth/operation-not-allowed':
      return {
        needsProviderSetup: true,
        message:
          'User ID & password sign-in is not enabled yet in Firebase Console. Open Authentication > Sign-in method, enable Email/Password, and click Save.',
      };
    default:
      return {
        message: 'Could not complete sign-in right now. Please try again.',
      };
  }
}
