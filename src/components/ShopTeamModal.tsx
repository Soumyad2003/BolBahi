import { useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  ExternalLink,
  LogOut,
  RefreshCw,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { ShopDoc, ShopMemberDoc, UserProfileDoc } from '../../shared/types';

interface ShopTeamModalProps {
  open: boolean;
  onClose: () => void;
  shop: ShopDoc | null;
  profile: UserProfileDoc | null;
  members: ShopMemberDoc[];
  onRotateInviteCode: () => Promise<void>;
  onRemoveWorker: (workerUid: string) => Promise<void>;
  onLeaveShop: () => Promise<void>;
}

export function ShopTeamModal({
  open,
  onClose,
  shop,
  profile,
  members,
  onRotateInviteCode,
  onRemoveWorker,
  onLeaveShop,
}: ShopTeamModalProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const isOwner = profile?.role === 'owner';
  const inviteCode = shop?.inviteCode || '—';
  const shopName = shop?.name || profile?.shopName || 'My Shop';

  const whatsappInviteText = encodeURIComponent(
    `Join ${shopName} on BolBahi!\n\n1. Open BolBahi and tap "Join Shop"\n2. Enter Shop Invite Code: ${inviteCode}\n3. Choose your username & password to start billing together.`
  );
  const whatsappInviteUrl = `https://wa.me/?text=${whatsappInviteText}`;

  const handleCopyCode = async () => {
    if (!inviteCode || inviteCode === '—') return;
    try {
      await navigator.clipboard.writeText(inviteCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2200);
    } catch {
      setErrorMsg('Could not copy automatically. Select and copy the code manually.');
    }
  };

  const handleRotate = async () => {
    if (rotating) return;
    setErrorMsg(null);
    setRotating(true);
    try {
      await onRotateInviteCode();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate new invite code.');
    } finally {
      setRotating(false);
    }
  };

  const handleRemove = async (workerUid: string) => {
    if (busyUid) return;
    setErrorMsg(null);
    setBusyUid(workerUid);
    try {
      await onRemoveWorker(workerUid);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove worker.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleLeave = async () => {
    if (!confirmLeave) {
      setConfirmLeave(true);
      setTimeout(() => setConfirmLeave(false), 4500);
      return;
    }
    setErrorMsg(null);
    setBusyUid('self');
    try {
      await onLeaveShop();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not leave shop.');
    } finally {
      setBusyUid(null);
      setConfirmLeave(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shop-team-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-stone-200 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-xl p-6 space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="shop-team-modal-title"
              className="text-xl font-bold text-stone-900 truncate"
            >
              {shopName}
            </h2>
            <p className="text-sm text-stone-600 mt-0.5">
              Signed in as <strong>{profile?.displayName}</strong>{' '}
              <span className="font-mono text-xs text-stone-500">@{profile?.username}</span> ·{' '}
              <span className="capitalize font-semibold text-emerald-700">{profile?.role}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Shop & Team dialog"
            className="min-h-[40px] min-w-[40px] rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-100 inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
            {errorMsg}
          </div>
        )}

        {/* Shop Invite Code Card */}
        <div className="p-4 rounded-xl bg-stone-50 border border-stone-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
              Shop Invite Code
            </span>
            {isOwner && (
              <button
                type="button"
                onClick={() => void handleRotate()}
                disabled={rotating}
                className="text-xs font-semibold text-stone-700 hover:text-stone-900 inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
                <span>{rotating ? 'Rotating...' : 'Generate New Code'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 bg-white border border-stone-300 rounded-xl px-4 py-3">
            <span
              data-testid="shop-invite-code"
              className="font-mono text-2xl font-extrabold tracking-widest text-stone-900 select-all"
            >
              {inviteCode}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyCode()}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedCode ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Code</span>
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600">
            <span>Share with workers so they can join on the Sign-In screen.</span>
            <a
              href={whatsappInviteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>Share via WhatsApp</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Team Roster */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-emerald-700" />
              <span>Shop Team ({members.length})</span>
            </h3>
            <span className="text-xs text-stone-500">Live Firestore sync</span>
          </div>

          <ul className="divide-y divide-stone-200 border border-stone-200 rounded-xl overflow-hidden">
            {members.map((member) => {
              const isSelf = member.uid === profile?.uid;
              const canRemove = isOwner && member.role === 'worker' && !isSelf;
              return (
                <li
                  key={member.uid}
                  className="px-4 py-3 bg-white flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-stone-900 truncate">
                        {member.displayName}
                        {isSelf ? ' (You)' : ''}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-semibold ${
                          member.role === 'owner'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-stone-100 text-stone-700 border border-stone-200'
                        }`}
                      >
                        {member.role === 'owner' ? (
                          <Crown className="w-3 h-3" />
                        ) : (
                          <UserCheck className="w-3 h-3" />
                        )}
                        <span>{member.role === 'owner' ? 'Owner' : 'Worker'}</span>
                      </span>
                    </div>
                    <p className="text-xs font-mono text-stone-500 mt-0.5">@{member.username}</p>
                  </div>

                  {canRemove && (
                    <button
                      type="button"
                      onClick={() => void handleRemove(member.uid)}
                      disabled={busyUid === member.uid}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{busyUid === member.uid ? 'Removing...' : 'Remove'}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        {/* Worker Leave Shop Action */}
        {profile?.role === 'worker' && (
          <div className="pt-2 border-t border-stone-200 flex items-center justify-between gap-3">
            <span className="text-xs text-stone-500">
              Leaving revokes your access to this shop&rsquo;s stock &amp; Khata.
            </span>
            <button
              type="button"
              onClick={() => void handleLeave()}
              disabled={busyUid === 'self'}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
                confirmLeave
                  ? 'bg-red-600 border-red-600 text-white'
                  : 'border-red-200 text-red-700 hover:bg-red-50'
              }`}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{confirmLeave ? 'Confirm Leave?' : 'Leave Shop'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
