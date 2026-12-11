import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  KeyRound,
  LogOut,
  ShieldCheck,
  Store,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, FIREBASE_AUTH_PROVIDERS_URL, googleProvider } from '../firebase/config';
import {
  createShopWithOwner,
  ensureBaseUserProfile,
  getUserProfile,
  joinShopWithInviteCode,
} from '../firebase/shopService';
import {
  deriveUsernameFromEmail,
  mapFirebaseAuthError,
  normalizeInviteCode,
  normalizeUsername,
  usernameToAuthEmail,
  validateInviteCode,
  validatePassword,
  validateUsername,
} from '../utils/authHelpers';
import type { UserProfileDoc } from '../../shared/types';

type AuthTab = 'signin' | 'create_shop' | 'join_shop';

interface AuthScreenProps {
  /** Present when user is already signed in (e.g. via Google or after leaving/removal) and needs to create or join a shop */
  signedInUser: User | null;
  existingProfile: UserProfileDoc | null;
  noticeBanner: string | null;
  onAuthComplete: (profile: UserProfileDoc) => void;
  onSignOut: () => Promise<void>;
}

export function AuthScreen({
  signedInUser,
  existingProfile,
  noticeBanner,
  onAuthComplete,
  onSignOut,
}: AuthScreenProps) {
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsEmailPasswordSetup, setNeedsEmailPasswordSetup] = useState(false);

  const isShopSetupOnly = Boolean(signedInUser) && !submitting;
  const [tab, setTab] = useState<AuthTab>(signedInUser ? 'join_shop' : 'signin');

  const [username, setUsername] = useState(
    existingProfile?.username ||
      (signedInUser ? deriveUsernameFromEmail(signedInUser.email, signedInUser.uid) : '')
  );
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState(
    existingProfile?.displayName || signedInUser?.displayName || ''
  );
  const [shopName, setShopName] = useState('');
  const [inviteCode, setInviteCode] = useState('');

  useEffect(() => {
    if (isShopSetupOnly) {
      setTab((prev) => (prev === 'signin' ? 'join_shop' : prev));
      if (signedInUser) {
        setDisplayName((prev) => prev || existingProfile?.displayName || signedInUser.displayName || '');
      }
    }
  }, [isShopSetupOnly, signedInUser, existingProfile?.displayName]);

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setErrorMsg(null);
    setNeedsEmailPasswordSetup(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setNeedsEmailPasswordSetup(false);

    // Post-login Create/Join Shop mode (already authenticated via Google or existing username)
    if (signedInUser) {
      const effectiveUsername =
        existingProfile?.username ||
        deriveUsernameFromEmail(signedInUser.email, signedInUser.uid);
      const effectiveDisplayName =
        displayName.trim() ||
        existingProfile?.displayName ||
        signedInUser.displayName ||
        effectiveUsername;

      if (tab === 'create_shop') {
        if (!shopName.trim()) {
          setErrorMsg('Please enter your Kirana shop name.');
          return;
        }
        setSubmitting(true);
        try {
          const { profile } = await createShopWithOwner({
            uid: signedInUser.uid,
            username: effectiveUsername,
            displayName: effectiveDisplayName,
            shopName: shopName.trim(),
          });
          onAuthComplete(profile);
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Could not create shop.');
        } finally {
          setSubmitting(false);
        }
        return;
      }

      const codeErr = validateInviteCode(inviteCode);
      if (codeErr) {
        setErrorMsg(codeErr);
        return;
      }
      setSubmitting(true);
      try {
        const { profile } = await joinShopWithInviteCode({
          uid: signedInUser.uid,
          username: effectiveUsername,
          displayName: effectiveDisplayName,
          inviteCode: normalizeInviteCode(inviteCode),
        });
        onAuthComplete(profile);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not join shop.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Signed-out flows: Sign In / Create Shop / Join Shop with Username + Password
    const userErr = validateUsername(username);
    if (userErr) {
      setErrorMsg(userErr);
      return;
    }
    const passErr = validatePassword(password);
    if (passErr) {
      setErrorMsg(passErr);
      return;
    }

    const cleanUsername = normalizeUsername(username);
    const authEmail = usernameToAuthEmail(cleanUsername);

    if (tab === 'signin') {
      setSubmitting(true);
      try {
        const cred = await signInWithEmailAndPassword(auth, authEmail, password);
        const profile = await ensureBaseUserProfile({
          uid: cred.user.uid,
          username: cleanUsername,
          displayName: cred.user.displayName || cleanUsername,
        });
        onAuthComplete(profile);
      } catch (err) {
        const mapped = mapFirebaseAuthError(err);
        setErrorMsg(mapped.message);
        setNeedsEmailPasswordSetup(Boolean(mapped.needsEmailPasswordProvider));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const cleanDisplayName = displayName.trim();
    if (!cleanDisplayName) {
      setErrorMsg('Please enter your name (shown on bills you log).');
      return;
    }

    if (tab === 'create_shop') {
      if (!shopName.trim()) {
        setErrorMsg('Please enter your Kirana shop name.');
        return;
      }
      setSubmitting(true);
      try {
        const cred = await createUserWithEmailAndPassword(auth, authEmail, password);
        await updateProfile(cred.user, { displayName: cleanDisplayName }).catch(() => {});
        const { profile } = await createShopWithOwner({
          uid: cred.user.uid,
          username: cleanUsername,
          displayName: cleanDisplayName,
          shopName: shopName.trim(),
        });
        onAuthComplete(profile);
      } catch (err) {
        const mapped = mapFirebaseAuthError(err);
        setErrorMsg(mapped.message);
        setNeedsEmailPasswordSetup(Boolean(mapped.needsEmailPasswordProvider));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // tab === 'join_shop'
    const codeErr = validateInviteCode(inviteCode);
    if (codeErr) {
      setErrorMsg(codeErr);
      return;
    }

    setSubmitting(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, authEmail, password);
      await updateProfile(cred.user, { displayName: cleanDisplayName }).catch(() => {});
      try {
        const { profile } = await joinShopWithInviteCode({
          uid: cred.user.uid,
          username: cleanUsername,
          displayName: cleanDisplayName,
          inviteCode: normalizeInviteCode(inviteCode),
        });
        onAuthComplete(profile);
      } catch (joinErr) {
        // Account created, invite code invalid: create base profile so user can re-enter code without re-registering
        await ensureBaseUserProfile({
          uid: cred.user.uid,
          username: cleanUsername,
          displayName: cleanDisplayName,
        }).catch(() => {});
        setErrorMsg(joinErr instanceof Error ? joinErr.message : 'Invalid Shop Invite Code.');
      }
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setErrorMsg(mapped.message);
      setNeedsEmailPasswordSetup(Boolean(mapped.needsEmailPasswordProvider));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (submitting) return;
    setErrorMsg(null);
    setNeedsEmailPasswordSetup(false);
    setSubmitting(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const profile = await getUserProfile(cred.user.uid);
      if (profile) {
        onAuthComplete(profile);
      } else {
        setDisplayName((prev) => prev || cred.user.displayName || '');
        setTab('join_shop');
      }
    } catch (err) {
      const mapped = mapFirebaseAuthError(err);
      setErrorMsg(mapped.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F5F4] flex flex-col justify-center py-8 px-4 sm:px-6 overflow-x-hidden">
      <div className="max-w-md w-full mx-auto space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="w-14 h-14 rounded-2xl bg-emerald-600 text-white flex items-center justify-center mx-auto shadow-sm">
            <Store className="w-8 h-8" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-stone-900">BolBahi</h1>
          <p className="text-sm text-stone-600">
            Voice-first Kirana counter &amp; Khata synced across your entire shop team
          </p>
        </div>

        {/* Main Card */}
        <div className="bg-white border border-stone-200 rounded-2xl p-6 shadow-xs space-y-5">
          {noticeBanner && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>{noticeBanner}</span>
            </div>
          )}

          {isShopSetupOnly ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-stone-200">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                    Signed In As
                  </p>
                  <p className="text-base font-bold text-stone-900 truncate">
                    {existingProfile?.displayName || signedInUser?.displayName || 'Shop Member'}{' '}
                    <span className="font-mono text-xs text-stone-500 font-normal">
                      @{existingProfile?.username || deriveUsernameFromEmail(signedInUser?.email, signedInUser?.uid || '')}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-stone-200 text-xs font-semibold text-stone-700 hover:bg-stone-50 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5 p-1 bg-stone-100 rounded-xl" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'join_shop'}
                  onClick={() => switchTab('join_shop')}
                  className={`min-h-[40px] px-3 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                    tab === 'join_shop'
                      ? 'bg-white text-stone-900 shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Join a Shop
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'create_shop'}
                  onClick={() => switchTab('create_shop')}
                  className={`min-h-[40px] px-3 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                    tab === 'create_shop'
                      ? 'bg-white text-stone-900 shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Create Shop
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1 p-1 bg-stone-100 rounded-xl" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'signin'}
                onClick={() => switchTab('signin')}
                className={`min-h-[40px] px-2 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  tab === 'signin'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'create_shop'}
                onClick={() => switchTab('create_shop')}
                className={`min-h-[40px] px-2 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  tab === 'create_shop'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Create Shop
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'join_shop'}
                onClick={() => switchTab('join_shop')}
                className={`min-h-[40px] px-2 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  tab === 'join_shop'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Join Shop
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {tab === 'create_shop' && (
              <div>
                <label
                  htmlFor="auth-shop-name"
                  className="block text-sm font-semibold text-stone-800 mb-1.5"
                >
                  Shop Name
                </label>
                <input
                  id="auth-shop-name"
                  type="text"
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="e.g. Sharma Kirana Store"
                  maxLength={120}
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-stone-300 bg-white text-stone-900 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                />
              </div>
            )}

            {tab === 'join_shop' && (
              <div>
                <label
                  htmlFor="auth-invite-code"
                  className="block text-sm font-semibold text-stone-800 mb-1.5"
                >
                  Shop Invite Code
                </label>
                <input
                  id="auth-invite-code"
                  type="text"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder="e.g. BOL-7X4P92"
                  maxLength={24}
                  autoCapitalize="characters"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-stone-300 bg-white text-stone-900 font-mono text-base tracking-wider uppercase placeholder:normal-case focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                />
                <p className="text-xs text-stone-500 mt-1">
                  Get this code from your shop owner&rsquo;s <strong>Shop &amp; Team</strong> menu.
                </p>
              </div>
            )}

            {tab !== 'signin' && (
              <div>
                <label
                  htmlFor="auth-display-name"
                  className="block text-sm font-semibold text-stone-800 mb-1.5"
                >
                  Your Name
                </label>
                <input
                  id="auth-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={tab === 'create_shop' ? 'e.g. Rajesh Sharma' : 'e.g. Amit (Counter 2)'}
                  maxLength={80}
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-stone-300 bg-white text-stone-900 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                />
              </div>
            )}

            {!isShopSetupOnly && (
              <>
                <div>
                  <label
                    htmlFor="auth-username"
                    className="block text-sm font-semibold text-stone-800 mb-1.5"
                  >
                    Username
                  </label>
                  <input
                    id="auth-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. rajesh_shop"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={30}
                    className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-stone-300 bg-white text-stone-900 font-mono text-base focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                  />
                  {tab !== 'signin' && (
                    <p className="text-xs text-stone-500 mt-1">
                      3–30 chars: lowercase letters, numbers, dots, underscores, or hyphens.
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-sm font-semibold text-stone-800 mb-1.5"
                  >
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    autoComplete={tab === 'signin' ? 'current-password' : 'new-password'}
                    className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-stone-300 bg-white text-stone-900 text-base focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                  />
                </div>
              </>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-900 text-sm space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{errorMsg}</span>
                </div>
                {needsEmailPasswordSetup && (
                  <div className="pt-2 border-t border-red-200 text-xs text-red-950 space-y-1.5">
                    <p className="font-semibold">One-time Firebase Console step (takes 10s):</p>
                    <ol className="list-decimal list-inside space-y-0.5">
                      <li>Open Firebase Authentication &rarr; Sign-in method</li>
                      <li>Click <strong>Email/Password</strong> &rarr; toggle <strong>Enable</strong> &rarr; Save</li>
                    </ol>
                    <a
                      href={FIREBASE_AUTH_PROVIDERS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-emerald-800 hover:underline pt-1"
                    >
                      <span>Open Firebase Sign-in Methods</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white font-bold text-base inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {tab === 'signin' ? (
                <>
                  <KeyRound className="w-4 h-4" />
                  <span>{submitting ? 'Signing in...' : 'Sign In to Shop'}</span>
                </>
              ) : tab === 'create_shop' ? (
                <>
                  <Store className="w-4 h-4" />
                  <span>{submitting ? 'Setting up shop...' : 'Create Shop & Start Billing'}</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>{submitting ? 'Joining shop...' : 'Join Shop as Worker'}</span>
                </>
              )}
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          {!isShopSetupOnly && (
            <>
              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-stone-200" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-white px-2.5 text-stone-500 font-medium">or</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={submitting}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <span>Continue with Google</span>
              </button>
            </>
          )}
        </div>

        {/* Multi-worker sync explainer */}
        <div className="text-center">
          <p className="text-xs text-stone-600 flex items-center justify-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>
              Multiple workers can sign in on their own phones and share live stock &amp; Khata.
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
