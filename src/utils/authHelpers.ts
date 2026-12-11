export const SYNTHETIC_EMAIL_DOMAIN = 'bolbahi.shop';

const USERNAME_PATTERN = /^[a-z0-9_.-]{3,30}$/;
const INVITE_CODE_PATTERN = /^[A-Z0-9-]{6,24}$/;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase().replace(/^@+/, '');
}

export function validateUsername(raw: string): string | null {
  const cleaned = normalizeUsername(raw);
  if (cleaned.length < 3) {
    return 'Username must be at least 3 characters.';
  }
  if (cleaned.length > 30) {
    return 'Username must be 30 characters or fewer.';
  }
  if (!USERNAME_PATTERN.test(cleaned)) {
    return 'Use only lowercase letters, numbers, dots (.), hyphens (-), or underscores (_).';
  }
  return null;
}

export function validatePassword(password: string): string | null {
  if (password.length < 6) {
    return 'Password must be at least 6 characters.';
  }
  if (password.length > 128) {
    return 'Password is too long.';
  }
  return null;
}

export function usernameToAuthEmail(rawUsername: string): string {
  const normalized = normalizeUsername(rawUsername);
  return `${normalized}@${SYNTHETIC_EMAIL_DOMAIN}`;
}

export function deriveUsernameFromEmail(email: string | null | undefined, uid: string): string {
  const rawLocal = (email ?? '').split('@')[0] ?? '';
  const sanitized = rawLocal
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, 30);

  if (sanitized.length >= 3 && USERNAME_PATTERN.test(sanitized)) {
    return sanitized;
  }

  const uidSuffix = uid
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 12);
  return `user_${uidSuffix || 'shop'}`.slice(0, 30);
}

export function normalizeInviteCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
}

export function validateInviteCode(raw: string): string | null {
  const normalized = normalizeInviteCode(raw);
  if (normalized.length < 6 || !INVITE_CODE_PATTERN.test(normalized)) {
    return 'Enter a valid Shop Invite Code (e.g. BOL-7X4P92).';
  }
  return null;
}

export function generateShopInviteCode(): string {
  let token = '';
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < bytes.length; i += 1) {
      token += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
    }
  } else {
    for (let i = 0; i < 6; i += 1) {
      token += INVITE_ALPHABET[Math.floor(Math.random() * INVITE_ALPHABET.length)];
    }
  }
  return `BOL-${token}`;
}

export function generateShopId(shopName: string, nowMs: number = Date.now()): string {
  const slug =
    shopName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'kirana';
  const suffix = nowMs.toString(36).slice(-5) + Math.random().toString(36).slice(2, 6);
  return `shop_${slug}_${suffix}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
}

export interface MappedAuthError {
  message: string;
  needsEmailPasswordProvider?: boolean;
}

export function mapFirebaseAuthError(error: unknown): MappedAuthError {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');

  switch (code) {
    case 'auth/operation-not-allowed':
    case 'auth/configuration-not-found':
      return {
        message:
          'Username & password sign-in is not enabled yet in Firebase Console. Enable the Email/Password provider in Firebase Authentication to activate username login.',
        needsEmailPasswordProvider: true,
      };
    case 'auth/email-already-in-use':
      return {
        message: 'That username is already taken. Try another username or sign in instead.',
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return {
        message: 'Incorrect username or password. Please check both and try again.',
      };
    case 'auth/weak-password':
      return {
        message: 'Password is too weak. Please choose at least 6 characters.',
      };
    case 'auth/invalid-email':
      return {
        message: 'Username contains unsupported characters. Use letters, numbers, dots, or underscores.',
      };
    case 'auth/too-many-requests':
      return {
        message: 'Too many sign-in attempts. Please wait a minute and try again.',
      };
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return {
        message: 'Google sign-in window was closed before completing.',
      };
    case 'auth/network-request-failed':
      return {
        message: 'Network error while reaching Firebase. Check your internet connection and retry.',
      };
    default:
      if (rawMessage.includes('operation-not-allowed')) {
        return {
          message:
            'Username & password sign-in is not enabled yet in Firebase Console. Enable Email/Password in Firebase Authentication.',
          needsEmailPasswordProvider: true,
        };
      }
      return {
        message: rawMessage || 'Could not complete authentication. Please try again.',
      };
  }
}
