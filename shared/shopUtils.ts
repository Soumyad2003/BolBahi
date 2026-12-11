export function getTodayDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function makeDocId(prefix: string, slug: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return `${safePrefix}_${safeSlug}`;
}

const LEADING_TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'shri', 'smt', 'kumari', 'er']);
const FEMININE_TITLES = new Set(['mrs', 'ms', 'miss', 'smt', 'kumari']);
const TRAILING_HONORIFICS = new Set([
  'ji',
  'jee',
  'bhai',
  'bhaiya',
  'bhaiyaa',
  'didi',
  'di',
  'bhabhi',
  'aunty',
  'auntie',
  'uncle',
  'sahab',
  'saab',
  'sir',
  'madam',
  'maam',
  'devi',
  'ben',
  'bai',
]);
const FEMININE_HONORIFICS = new Set(['didi', 'di', 'bhabhi', 'aunty', 'auntie', 'madam', 'maam', 'devi', 'ben', 'bai']);
const COMMON_FEMININE_FIRST_NAMES = new Set([
  'aarti', 'anita', 'anjali', 'asha', 'bhavna', 'chitra', 'deepa', 'divya', 'geeta', 'gita',
  'jyoti', 'kajal', 'kanchan', 'kavita', 'khushi', 'komal', 'lakshmi', 'laxmi', 'madhu', 'mamta',
  'manju', 'maya', 'meena', 'mina', 'naina', 'nandini', 'neha', 'nisha', 'padma', 'pallavi',
  'payal', 'pooja', 'poonam', 'preeti', 'priya', 'punam', 'radha', 'rakhi', 'rani', 'rashi',
  'rashmi', 'reena', 'rekha', 'renu', 'richa', 'ritu', 'roshni', 'ruchi', 'sakshi', 'sangeeta',
  'sapna', 'sarita', 'savita', 'seema', 'shalini', 'shanti', 'shikha', 'shilpa', 'shivani',
  'shobha', 'shruti', 'shweta', 'simran', 'sita', 'smriti', 'sneha', 'sonali', 'sonam', 'sonia',
  'srishti', 'sudha', 'suman', 'sunita', 'swati', 'tanvi', 'tanya', 'trisha', 'uma', 'usha',
  'vaishali', 'vandana', 'varsha', 'veena', 'vidya',
]);

export interface CustomerAliasSuggestions {
  prefilled: string[];
  extraSuggestions: string[];
}

function dedupeAliases(candidates: string[], limit: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    const clean = raw.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Generates Indian kirana voice alias suggestions from a customer's typed name.
 * Strips leading titles, avoids doubling trailing honorifics, and caps output
 * to stay strictly within Firestore's 15-alias / 60-char bounds.
 */
export function suggestCustomerVoiceAliases(rawName: string): CustomerAliasSuggestions {
  const cleaned = rawName
    .toLowerCase()
    .replace(/[.,/\\()[\]{}:;!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 2) {
    return { prefilled: [], extraSuggestions: [] };
  }

  const rawTokens = cleaned.split(' ').filter(Boolean);
  let isFeminine = false;

  // Strip leading titles (Mr., Mrs., Smt., Dr., etc.)
  const tokens = [...rawTokens];
  while (tokens.length > 1 && LEADING_TITLES.has(tokens[0])) {
    if (FEMININE_TITLES.has(tokens[0])) isFeminine = true;
    tokens.shift();
  }

  // Strip trailing honorifics (ji, bhai, didi, etc.) for base-name derivation
  let trailingHonorific = '';
  if (tokens.length > 1 && TRAILING_HONORIFICS.has(tokens[tokens.length - 1])) {
    trailingHonorific = tokens.pop()!;
    if (FEMININE_HONORIFICS.has(trailingHonorific)) isFeminine = true;
  }

  const coreFull = tokens.join(' ').trim();
  if (coreFull.length < 2) {
    return { prefilled: dedupeAliases([cleaned], 5), extraSuggestions: [] };
  }

  const firstName = tokens[0];
  const lastName = tokens.length >= 2 ? tokens[tokens.length - 1] : '';

  if (COMMON_FEMININE_FIRST_NAMES.has(firstName)) {
    isFeminine = true;
  }

  const prefilledCandidates: string[] = [];
  const extraCandidates: string[] = [];

  if (trailingHonorific) {
    prefilledCandidates.push(`${coreFull} ${trailingHonorific}`);
  }
  prefilledCandidates.push(coreFull);
  if (firstName !== coreFull) {
    prefilledCandidates.push(firstName);
  }

  if (lastName) {
    prefilledCandidates.push(`${lastName} ji`);
  }
  prefilledCandidates.push(`${firstName} ji`);

  if (isFeminine) {
    prefilledCandidates.push(`${firstName} didi`);
    if (lastName) {
      extraCandidates.push(`${lastName} aunty`, `${lastName} bhabhi`);
    }
    extraCandidates.push(`${firstName} bhabhi`, `${firstName} aunty`, 'didi');
  } else {
    prefilledCandidates.push(`${firstName} bhai`);
    if (lastName) {
      extraCandidates.push(`${lastName} uncle`, `${lastName} sahab`);
    }
    extraCandidates.push(`${firstName} uncle`, `${firstName} didi`, `${firstName} bhabhi`);
  }

  const prefilled = dedupeAliases(prefilledCandidates, 5);
  const prefilledSet = new Set(prefilled);
  const extraSuggestions = dedupeAliases(
    extraCandidates.filter((c) => !prefilledSet.has(c.trim().toLowerCase())),
    6
  );

  return { prefilled, extraSuggestions };
}

const WALK_IN_NAMES = new Set([
  'walk-in customer',
  'walk in customer',
  'walk-in cash customer',
  'walk in cash customer',
  'walk-in',
  'walk in',
  'cash customer',
  'cash',
  'customer',
  'select customer',
  'unknown',
]);

export function isWalkInCustomerName(name: string | null | undefined): boolean {
  const clean = (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return clean.length === 0 || WALK_IN_NAMES.has(clean);
}

export function formatCustomerNameTitleCase(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ')
    .slice(0, 120);
}

/**
 * Returns true when a draft bill has pending udhaar (> 0) for a walk-in / unsaved customer,
 * meaning the shopkeeper must confirm the customer's real name and 10-digit phone number
 * (or pick an existing saved customer) before saving.
 */
export function draftNeedsNewCustomerDetails(draft: {
  newUdhaar: number;
  ambiguousCustomers: unknown[];
  customerId: string | null;
  customerName: string;
  isWalkIn?: boolean;
}): boolean {
  if (draft.newUdhaar <= 0) return false;
  if (draft.ambiguousCustomers.length > 1) return false;
  return Boolean(draft.isWalkIn) || !draft.customerId || isWalkInCustomerName(draft.customerName);
}

export function validateNewUdhaarCustomerInput(
  rawName: string,
  rawPhone: string
): { valid: boolean; cleanName: string; cleanPhone: string; error: string | null } {
  const cleanName = rawName.trim().replace(/\s+/g, ' ').slice(0, 120);
  const cleanPhone = rawPhone.replace(/[^0-9]/g, '').slice(0, 15);

  if (cleanName.length < 2 || isWalkInCustomerName(cleanName)) {
    return {
      valid: false,
      cleanName,
      cleanPhone,
      error: "Confirm the customer's real name to save udhaar.",
    };
  }
  if (cleanPhone.length < 10 || cleanPhone.length > 15) {
    return {
      valid: false,
      cleanName,
      cleanPhone,
      error: 'Enter a valid 10-digit phone number to save udhaar.',
    };
  }
  return { valid: true, cleanName, cleanPhone, error: null };
}

/**
 * WhatsApp receipts are only offered when the customer has a saved/entered phone number
 * OR the transaction includes udhaar (regular or credit customer).
 * Walk-in cash/UPI customers with no phone and no udhaar skip WhatsApp sharing.
 */
export function shouldOfferWhatsappReceipt(record: {
  customerPhone?: string | null;
  pendingNewCustomerPhone?: string | null;
  newUdhaar: number;
}): boolean {
  if (record.newUdhaar > 0) return true;
  const primaryDigits = (record.customerPhone ?? '').replace(/[^0-9]/g, '');
  if (primaryDigits.length >= 10) return true;
  const pendingDigits = (record.pendingNewCustomerPhone ?? '').replace(/[^0-9]/g, '');
  return pendingDigits.length >= 10;
}

export const MAX_TRANSACTION_NOTE_LENGTH = 200;

export function normalizeTransactionNote(raw: string | null | undefined): string {
  return (raw ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TRANSACTION_NOTE_LENGTH);
}
