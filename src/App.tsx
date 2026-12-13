import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { Loader2 } from 'lucide-react';
import type {
  CustomerDoc,
  DraftBill,
  ItemDoc,
  LowStockAlertItem,
  ParserMode,
  RestockDraft,
  ShopDoc,
  ShopMemberDoc,
  SupplierDoc,
  TodayStats,
  TransactionDoc,
  UndoBillPayload,
  UserProfileDoc,
  VoiceParseResponse,
} from '../shared/types';
import {
  draftNeedsNewCustomerDetails,
  getTodayDateKey,
  MAX_TRANSACTION_NOTE_LENGTH,
  shouldOfferWhatsappReceipt,
  validateNewUdhaarCustomerInput,
} from '../shared/shopUtils';
import {
  buildPostConfirmLowStockSpeech,
  buildRestockDraftFromAlerts,
  buildRestockSpokenSummary,
} from '../shared/restockMath';
import { auth } from './firebase/config';
import {
  addCustomerCloud,
  addItemCloud,
  addSupplierCloud,
  clearCachedUserProfileLocal,
  clearUserShopReference,
  confirmDraftBillCloud,
  getUserProfile,
  leaveShopAsWorker,
  removeShopWorker,
  restockItemCloud,
  restockItemsBatchCloud,
  rotateShopInviteCode,
  settleCustomerUdhaarCloud,
  subscribeToShopData,
  undoTransactionCloud,
  updateTransactionNoteCloud,
} from './firebase/shopService';
import {
  parseVoiceLocallyInBrowser,
  recalculateDraftLocallyInBrowser,
} from './utils/offlineVoiceEngine';
import { speakHinglish, stopSpeaking } from './utils/voiceAndWhatsapp';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { ShopTeamModal } from './components/ShopTeamModal';
import { Header, type ActiveTab, type ParserBadgeLabel } from './components/Header';
import { CounterTab } from './components/CounterTab';
import { KhataTab } from './components/KhataTab';
import { GallaStockTab } from './components/GallaStockTab';
import { BottomNav } from './components/BottomNav';

function BolBahiApp() {
  const [hasGeminiKey, setHasGeminiKey] = useState<boolean | null>(null);

  // Auth & Multi-worker Shop State
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileDoc | null>(null);
  const [shop, setShop] = useState<ShopDoc | null>(null);
  const [members, setMembers] = useState<ShopMemberDoc[]>([]);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [teamModalOpen, setTeamModalOpen] = useState(false);
  const [cloudLoading, setCloudLoading] = useState(false);

  // Live Firestore Shop Data State
  const [items, setItems] = useState<ItemDoc[]>([]);
  const [customers, setCustomers] = useState<CustomerDoc[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierDoc[]>([]);
  const [transactions, setTransactions] = useState<TransactionDoc[]>([]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('counter');
  const [filterCustomerId, setFilterCustomerId] = useState<string | null>(null);
  const [parserMode, setParserMode] = useState<ParserMode>(() => {
    try {
      return window.localStorage.getItem('bolbahi_parser_mode') === 'offline' ? 'offline' : 'gemini';
    } catch {
      return 'gemini';
    }
  });
  const [parserLabel, setParserLabel] = useState<ParserBadgeLabel>(() => {
    try {
      return window.localStorage.getItem('bolbahi_parser_mode') === 'offline'
        ? 'Offline Local'
        : 'Gemini Flash-Lite';
    } catch {
      return 'Gemini Flash-Lite';
    }
  });
  const [muted, setMuted] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleParserModeChange = useCallback(
    (mode: ParserMode) => {
      setParserMode(mode);
      setParserLabel(
        mode === 'offline'
          ? 'Offline Local'
          : hasGeminiKey === false
            ? 'Offline Fallback'
            : 'Gemini Flash-Lite'
      );
      try {
        window.localStorage.setItem('bolbahi_parser_mode', mode);
      } catch {
        // Ignore storage errors in restricted contexts
      }
    },
    [hasGeminiKey]
  );

  const [draft, setDraft] = useState<DraftBill | null>(null);
  const [lowStockAlerts, setLowStockAlerts] = useState<LowStockAlertItem[]>([]);
  const [restockDraft, setRestockDraft] = useState<RestockDraft | null>(null);
  const [receivingGroupKey, setReceivingGroupKey] = useState<string | null>(null);
  const [processingVoice, setProcessingVoice] = useState(false);
  const [confirmingBill, setConfirmingBill] = useState(false);
  const [warningBanner, setWarningBanner] = useState<string | null>(null);
  const [lastSpokenReply, setLastSpokenReply] = useState<string | null>(null);

  const [lastSavedTx, setLastSavedTx] = useState<TransactionDoc | null>(null);
  const [undoPayload, setUndoPayload] = useState<UndoBillPayload | null>(null);
  const [undoSecondsLeft, setUndoSecondsLeft] = useState(0);

  const undoIntervalRef = useRef<number | null>(null);

  // Firebase Auth listener (read-only profile lookup; AuthScreen handles creation atomically)
  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      if (!nextUser) {
        setFirebaseUser(null);
        setUserProfile(null);
        setShop(null);
        setMembers([]);
        setItems([]);
        setCustomers([]);
        setSuppliers([]);
        setTransactions([]);
        setAuthReady(true);
        return;
      }

      setFirebaseUser(nextUser);
      try {
        const profile = await getUserProfile(nextUser.uid);
        if (!active) return;
        setUserProfile(profile);
      } catch (err) {
        if (!active) return;
        console.error('Failed to load user profile:', err);
        setAuthNotice('Could not load your shop profile. Please sign in again.');
      } finally {
        if (active) setAuthReady(true);
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Live Firestore Shop Subscriptions
  useEffect(() => {
    if (!firebaseUser || !userProfile?.shopId) return;

    setCloudLoading(true);
    let receivedInitialSnapshot = false;

    const unsub = subscribeToShopData({
      shopId: userProfile.shopId,
      uid: firebaseUser.uid,
      onShop: (nextShop) => {
        setShop(nextShop);
        if (!receivedInitialSnapshot) {
          receivedInitialSnapshot = true;
          setCloudLoading(false);
        }
      },
      onMembers: (nextMembers) => setMembers(nextMembers),
      onMembershipRevoked: () => {
        setShop(null);
        setMembers([]);
        setItems([]);
        setCustomers([]);
        setSuppliers([]);
        setTransactions([]);
        setTeamModalOpen(false);
        setAuthNotice(
          'Your access to this shop ended. Enter a new Shop Invite Code or create your own shop.'
        );
        void clearUserShopReference(firebaseUser.uid, userProfile.displayName).catch(() => {});
        setUserProfile((prev) =>
          prev ? { ...prev, shopId: '', shopName: '', role: 'none' } : null
        );
      },
      onSuppliers: (nextSuppliers) => setSuppliers(nextSuppliers),
      onItems: (nextItems) => {
        setItems(nextItems);
        if (!receivedInitialSnapshot) {
          receivedInitialSnapshot = true;
          setCloudLoading(false);
        }
      },
      onCustomers: (nextCustomers) => setCustomers(nextCustomers),
      onTransactions: (nextTransactions) => setTransactions(nextTransactions),
      onError: (err) => {
        setCloudLoading(false);
        console.error('Firestore listener error:', err);
        setWarningBanner('Live shop sync interrupted. Check your connection or reload.');
      },
    });

    const fallbackTimer = window.setTimeout(() => setCloudLoading(false), 3000);
    return () => {
      window.clearTimeout(fallbackTimer);
      unsub();
    };
  }, [firebaseUser, userProfile?.shopId, userProfile?.displayName]);

  // Check backend health / optional GEMINI_API_KEY availability
  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { hasGeminiKey?: boolean } | null) => {
        if (!active || !data) return;
        const keyAvailable = Boolean(data.hasGeminiKey);
        setHasGeminiKey(keyAvailable);
        if (!keyAvailable) {
          let storedMode: string | null = null;
          try {
            storedMode = window.localStorage.getItem('bolbahi_parser_mode');
          } catch {
            storedMode = null;
          }
          if (!storedMode) {
            setParserMode('offline');
            setParserLabel('Offline Local');
          } else if (storedMode !== 'offline') {
            setParserLabel('Offline Fallback');
          }
        }
      })
      .catch(() => {
        // Non-blocking health check
      });
    return () => {
      active = false;
    };
  }, []);

  // 5-Second Undo Countdown Timer
  useEffect(() => {
    if (undoSecondsLeft <= 0) {
      if (undoIntervalRef.current) {
        window.clearInterval(undoIntervalRef.current);
        undoIntervalRef.current = null;
      }
      return;
    }

    undoIntervalRef.current = window.setInterval(() => {
      setUndoSecondsLeft((prev) => {
        if (prev <= 1) {
          setUndoPayload(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (undoIntervalRef.current) {
        window.clearInterval(undoIntervalRef.current);
      }
    };
  }, [undoSecondsLeft]);

  const todayStats: TodayStats = useMemo(() => {
    const todayKey = getTodayDateKey();
    const todayTxs = transactions.filter((t) => t.dateKey === todayKey);
    return {
      totalSales: Math.round(todayTxs.reduce((s, t) => s + t.total, 0) * 100) / 100,
      cashTotal: Math.round(todayTxs.reduce((s, t) => s + t.cashPaid, 0) * 100) / 100,
      upiTotal: Math.round(todayTxs.reduce((s, t) => s + t.upiPaid, 0) * 100) / 100,
      udhaarTotal: Math.round(todayTxs.reduce((s, t) => s + t.newUdhaar, 0) * 100) / 100,
      billCount: todayTxs.length,
    };
  }, [transactions]);

  const lowStockCount = useMemo(
    () => items.filter((i) => i.stock <= i.reorderThreshold).length,
    [items]
  );

  const pendingSyncCount = useMemo(
    () => transactions.filter((t) => Boolean(t.pendingSync)).length,
    [transactions]
  );

  // Keep lastSavedTx.pendingSync live-synced with Firestore snapshot metadata
  const syncedLastSavedTx = useMemo(() => {
    if (!lastSavedTx) return null;
    const liveMatch = transactions.find((t) => t.id === lastSavedTx.id);
    if (!liveMatch) return lastSavedTx;
    return {
      ...lastSavedTx,
      pendingSync: Boolean(liveMatch.pendingSync),
      note: liveMatch.note ?? lastSavedTx.note,
    };
  }, [lastSavedTx, transactions]);

  const speak = useCallback(
    (msg: string) => {
      setLastSpokenReply(msg);
      const useGeminiTts = isOnline && parserMode === 'gemini' && hasGeminiKey !== false;
      speakHinglish(msg, muted, 'en-IN', useGeminiTts);
    },
    [isOnline, muted, parserMode, hasGeminiKey]
  );

  const handleReplaySpoken = useCallback(() => {
    if (!lastSpokenReply) return;
    const useGeminiTts = isOnline && parserMode === 'gemini' && hasGeminiKey !== false;
    speakHinglish(lastSpokenReply, false, 'en-IN', useGeminiTts);
  }, [isOnline, lastSpokenReply, parserMode, hasGeminiKey]);

  const recalculateOnServer = useCallback(
    async (nextDraft: DraftBill, announce = false) => {
      // Pure deterministic MRP-inclusive GST math runs identically in-browser with zero network dependency
      const localResult = recalculateDraftLocallyInBrowser(nextDraft);
      setDraft(localResult.draft);
      if (announce && localResult.spokenReply) {
        speak(localResult.spokenReply);
      }
    },
    [speak]
  );

  const handleConfirmDraft = useCallback(
    async (draftToConfirm?: DraftBill) => {
      const target = draftToConfirm ?? draft;
      if (!target || confirmingBill || !firebaseUser || !userProfile?.shopId) return;
      if (target.ambiguousCustomers.length > 1 || target.items.some((it) => it.rateMissing)) {
        return;
      }

      if (draftNeedsNewCustomerDetails(target)) {
        const check = validateNewUdhaarCustomerInput(
          target.pendingNewCustomerName ?? '',
          target.pendingNewCustomerPhone ?? ''
        );
        if (!check.valid) {
          setWarningBanner(
            check.error || "Confirm the customer's name and 10-digit phone to save udhaar."
          );
          if (check.cleanName.length >= 2 && check.cleanPhone.length < 10) {
            speak(`${check.cleanName} ka 10-digit phone number daalein udhaar save karne ke liye.`);
          } else {
            speak('Udhaar ke liye customer ka naam aur 10-digit phone number daalein pehle.');
          }
          return;
        }
      }

      setConfirmingBill(true);
      setWarningBanner(null);
      try {
        const cloudRes = await confirmDraftBillCloud({
          shopId: userProfile.shopId,
          actorUid: firebaseUser.uid,
          actorName: userProfile.displayName || userProfile.username,
          draft: target,
          catalogItems: items,
          customers,
          suppliers,
        });

        setDraft(null);
        setLastSavedTx(cloudRes.transaction);
        setUndoPayload(cloudRes.undoPayload);
        setUndoSecondsLeft(5);
        setLowStockAlerts(cloudRes.lowStockAlerts);
        if (cloudRes.savedOffline) {
          if (cloudRes.lowStockAlerts.length > 0) {
            speak(
              `Bill offline save ho gaya. Internet aane par sync ho jayega. ${buildPostConfirmLowStockSpeech(cloudRes.lowStockAlerts)}`
            );
          } else {
            speak('Bill offline save ho gaya. Internet aane par sync ho jayega.');
          }
        } else if (cloudRes.lowStockAlerts.length > 0) {
          speak(`Bill save ho gaya. ${buildPostConfirmLowStockSpeech(cloudRes.lowStockAlerts)}`);
        } else if (shouldOfferWhatsappReceipt(cloudRes.transaction)) {
          speak('Bill save ho gaya. WhatsApp receipt ready hai.');
        } else {
          speak('Bill save ho gaya.');
        }
      } catch (err) {
        setWarningBanner(err instanceof Error ? err.message : 'Failed to save bill.');
      } finally {
        setConfirmingBill(false);
      }
    },
    [draft, confirmingBill, firebaseUser, userProfile, items, customers, suppliers, speak]
  );

  const handleProcessUtterance = useCallback(
    async (utterance: string) => {
      if (!utterance.trim()) return;
      setProcessingVoice(true);
      setWarningBanner(null);

      const parsePayload = {
        utterance,
        activeDraft: draft,
        activeRestockDraft: restockDraft,
        lowStockAlertItems: lowStockAlerts,
        items,
        customers,
        suppliers,
        todayStats,
        parserMode,
      };

      try {
        let result: VoiceParseResponse;

        if (!isOnline || parserMode === 'offline') {
          result = parseVoiceLocallyInBrowser(
            parsePayload,
            !isOnline && parserMode === 'gemini' ? 'Offline Fallback' : 'Offline Local'
          );
        } else {
          try {
            const response = await fetch('/api/voice/parse', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(parsePayload),
            });
            if (!response.ok) {
              throw new Error('Could not process voice command.');
            }
            result = (await response.json()) as VoiceParseResponse;
          } catch {
            // Instant browser-side offline fallback when network/API is unreachable
            result = parseVoiceLocallyInBrowser(parsePayload, 'Offline Fallback');
          }
        }

        if (!isOnline) {
          setParserLabel(parserMode === 'offline' ? 'Offline Local' : 'Offline Fallback');
        } else if (parserMode === 'offline') {
          setParserLabel('Offline Local');
        } else if (result.parserSource === 'fallback' || hasGeminiKey === false) {
          setParserLabel('Offline Fallback');
        } else {
          setParserLabel('Gemini Flash-Lite');
        }

        if (result.bannerType === 'warning' && result.bannerMessage) {
          setWarningBanner(result.bannerMessage);
        }

        if (result.shouldConfirmActiveDraft && draft) {
          await handleConfirmDraft(draft);
          return;
        }

        if (result.shouldCancelRestockDraft) {
          setRestockDraft(null);
        }

        if (result.intent === 'ORDER_RESTOCK' && result.restockDraft !== undefined) {
          setRestockDraft(result.restockDraft);
          if (result.restockDraft) {
            setLowStockAlerts([]);
          }
        }

        if (result.draft !== undefined) {
          setDraft(result.draft);
        }

        if (result.targetTab !== activeTab) {
          setActiveTab(result.targetTab);
        }

        if (result.intent === 'QUERY_UDHAAR') {
          setFilterCustomerId(result.filterCustomerId);
        } else if (result.targetTab === 'khata') {
          setFilterCustomerId(result.filterCustomerId);
        }

        if (result.spokenReply) {
          speak(result.spokenReply);
        }
      } catch {
        const msg = 'Awaaz clear nahi aayi — phir se boliye';
        setWarningBanner(msg);
        speak(msg);
      } finally {
        setProcessingVoice(false);
      }
    },
    [
      isOnline,
      draft,
      restockDraft,
      lowStockAlerts,
      items,
      customers,
      suppliers,
      todayStats,
      parserMode,
      hasGeminiKey,
      activeTab,
      handleConfirmDraft,
      speak,
    ]
  );

  const handleUndoLastBill = async () => {
    if (!undoPayload || !userProfile?.shopId) return;
    const payload = undoPayload;
    setUndoPayload(null);
    setUndoSecondsLeft(0);
    setLastSavedTx(null);
    setLowStockAlerts([]);
    try {
      await undoTransactionCloud(userProfile.shopId, payload, userProfile.role === 'owner');
      speak('Pichla bill undo ho gaya.');
    } catch (err) {
      setWarningBanner(err instanceof Error ? err.message : 'Failed to undo last bill.');
    }
  };

  const handleDraftRestockFromAlerts = () => {
    if (lowStockAlerts.length === 0) return;
    const nextRestock = buildRestockDraftFromAlerts(
      lowStockAlerts,
      'Low stock alert order',
      'pre-router'
    );
    if (!nextRestock) return;
    setRestockDraft(nextRestock);
    setLowStockAlerts([]);
    speak(buildRestockSpokenSummary(nextRestock, false));
  };

  const handleUpdateRestockOrderQty = (itemId: string, nextQty: number) => {
    setRestockDraft((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        items: prev.items.map((it) =>
          it.itemId === itemId ? { ...it, orderQty: Math.max(1, nextQty), justUpdated: false } : it
        ),
      };
    });
  };

  const handleRemoveRestockItem = (itemId: string) => {
    setRestockDraft((prev) => {
      if (!prev) return null;
      const remaining = prev.items.filter((it) => it.itemId !== itemId);
      return remaining.length > 0 ? { ...prev, items: remaining } : null;
    });
  };

  const handleAssignRestockSupplier = (itemId: string, supplierId: string) => {
    setRestockDraft((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        items: prev.items.map((it) => (it.itemId === itemId ? { ...it, supplierId } : it)),
      };
    });
  };

  const handleMarkRestockSupplierSent = (groupKey: string) => {
    setRestockDraft((prev) => {
      if (!prev) return null;
      if (prev.sentSupplierIds.includes(groupKey)) return prev;
      return {
        ...prev,
        sentSupplierIds: [...prev.sentSupplierIds, groupKey],
      };
    });
  };

  const handleReceiveRestockSupplierGroup = async (groupKey: string, itemIds: string[]) => {
    if (!restockDraft || receivingGroupKey || !userProfile?.shopId) return;
    const linesToReceive = restockDraft.items.filter((l) => itemIds.includes(l.itemId));
    const entries = linesToReceive
      .map((line) => {
        const catalogItem = items.find((ci) => ci.id === line.itemId);
        return catalogItem ? { item: catalogItem, addedQty: line.orderQty } : null;
      })
      .filter((entry): entry is { item: ItemDoc; addedQty: number } => Boolean(entry));

    if (entries.length === 0) return;

    setReceivingGroupKey(groupKey);
    try {
      await restockItemsBatchCloud(userProfile.shopId, entries);
      setRestockDraft((prev) => {
        if (!prev) return null;
        const remaining = prev.items.filter((l) => !itemIds.includes(l.itemId));
        return remaining.length > 0 ? { ...prev, items: remaining } : null;
      });
      setLowStockAlerts((prev) => prev.filter((a) => !itemIds.includes(a.itemId)));
      speak(
        `${entries.map((e) => `${e.addedQty} ${e.item.unit} ${e.item.name}`).join(', ')} stock mein add ho gaya.`
      );
    } catch (err) {
      setWarningBanner(err instanceof Error ? err.message : 'Failed to update stock.');
    } finally {
      setReceivingGroupKey(null);
    }
  };

  const handleSelectAmbiguousCustomer = (customerId: string) => {
    if (!draft) return;
    const selected = customers.find((c) => c.id === customerId);
    if (!selected) return;
    const selectedIsWalkIn = selected.slug === 'walk-in';
    setWarningBanner(null);
    void recalculateOnServer(
      {
        ...draft,
        isWalkIn: selectedIsWalkIn,
        customerId: selected.id,
        customerName: selectedIsWalkIn ? 'Walk-in Customer' : selected.name,
        customerPhone: selectedIsWalkIn ? '' : selected.phone,
        prevUdhaar: selectedIsWalkIn ? 0 : selected.udhaarBalance,
        ambiguousCustomers: [],
        pendingNewCustomerName: selectedIsWalkIn ? draft.pendingNewCustomerName : '',
        pendingNewCustomerPhone: selectedIsWalkIn ? draft.pendingNewCustomerPhone : '',
        editedFields: ['customer'],
      },
      true
    );
  };

  const handleUpdateNewCustomer = (field: 'name' | 'phone', value: string) => {
    setWarningBanner(null);
    setDraft((prev) => {
      if (!prev) return null;
      return field === 'name'
        ? { ...prev, pendingNewCustomerName: value }
        : { ...prev, pendingNewCustomerPhone: value };
    });
  };

  const handleUpdateUnknownRate = (lineId: string, newRate: number, saveToCatalog: boolean) => {
    if (!draft) return;
    const nextItems = draft.items.map((it) =>
      it.id === lineId
        ? { ...it, unitPrice: newRate, rateMissing: newRate <= 0, saveToCatalog }
        : it
    );
    setWarningBanner(null);
    void recalculateOnServer({ ...draft, items: nextItems });
  };

  const handleUpdateLineQty = (lineId: string, newQty: number) => {
    if (!draft) return;
    const nextItems = draft.items.map((it) => (it.id === lineId ? { ...it, qty: newQty } : it));
    void recalculateOnServer({ ...draft, items: nextItems });
  };

  const handleRemoveLine = (lineId: string) => {
    if (!draft) return;
    const nextItems = draft.items.filter((it) => it.id !== lineId);
    if (nextItems.length === 0) {
      setDraft(null);
      return;
    }
    void recalculateOnServer({ ...draft, items: nextItems });
  };

  const handleUpdatePayment = (field: 'cashPaid' | 'upiPaid', amount: number) => {
    if (!draft) return;
    void recalculateOnServer({
      ...draft,
      [field]: amount,
      editedFields: [field],
    });
  };

  const handleUpdateDraftNote = (note: string) => {
    const trimmed = note.slice(0, MAX_TRANSACTION_NOTE_LENGTH);
    setDraft((prev) => (prev ? { ...prev, note: trimmed } : null));
  };

  const handleUpdateTransactionNote = async (transactionId: string, note: string) => {
    if (!userProfile?.shopId) return;
    try {
      const savedNote = await updateTransactionNoteCloud(userProfile.shopId, transactionId, note);
      setLastSavedTx((prev) =>
        prev && prev.id === transactionId ? { ...prev, note: savedNote } : prev
      );
    } catch (err) {
      setWarningBanner(err instanceof Error ? err.message : 'Failed to save bill note.');
    }
  };

  const handleSignOut = async () => {
    stopSpeaking();
    if (firebaseUser) {
      clearCachedUserProfileLocal(firebaseUser.uid);
    }
    setTeamModalOpen(false);
    setDraft(null);
    setRestockDraft(null);
    setLowStockAlerts([]);
    setLastSavedTx(null);
    setUndoPayload(null);
    setUndoSecondsLeft(0);
    setWarningBanner(null);
    setAuthNotice(null);
    await signOut(auth);
  };

  // Loading auth state
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F5F5F4] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-stone-700 font-semibold">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
          <span>Loading BolBahi...</span>
        </div>
      </div>
    );
  }

  // Gate on AuthScreen when signed out or signed in without an active shop
  if (!firebaseUser || !userProfile?.shopId) {
    return (
      <AuthScreen
        signedInUser={firebaseUser}
        existingProfile={userProfile}
        noticeBanner={authNotice}
        onAuthComplete={(profile) => {
          setAuthNotice(null);
          setUserProfile(profile);
        }}
        onSignOut={handleSignOut}
      />
    );
  }

  const activeShopName = shop?.name || userProfile.shopName || 'My Kirana Shop';
  const isOwner = userProfile.role === 'owner';

  return (
    <div className="min-h-screen bg-[#F5F5F4] pb-24 md:pb-10 overflow-x-hidden">
      <Header
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          if (tab !== 'khata') setFilterCustomerId(null);
        }}
        parserLabel={parserLabel}
        muted={muted}
        onToggleMute={() =>
          setMuted((m) => {
            const next = !m;
            if (next) stopSpeaking();
            return next;
          })
        }
        lowStockCount={lowStockCount}
        shopName={activeShopName}
        memberCount={members.length}
        isOnline={isOnline}
        pendingSyncCount={pendingSyncCount}
        onOpenTeamModal={() => setTeamModalOpen(true)}
        onSignOut={() => void handleSignOut()}
      />

      <main className="max-w-6xl mx-auto px-3 sm:px-6 pt-4 sm:pt-7">
        {cloudLoading ? (
          <div className="bg-white border border-stone-200 rounded-2xl p-10 flex flex-col items-center justify-center gap-3 text-stone-600">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
            <p className="text-sm font-semibold">Syncing shop catalog &amp; Khata...</p>
          </div>
        ) : activeTab === 'counter' ? (
          <CounterTab
            shopName={activeShopName}
            draft={draft}
            catalogItems={items}
            customers={customers}
            suppliers={suppliers}
            lowStockAlerts={lowStockAlerts}
            restockDraft={restockDraft}
            receivingGroupKey={receivingGroupKey}
            processingVoice={processingVoice}
            confirmingBill={confirmingBill}
            warningBanner={warningBanner}
            lastSpokenReply={lastSpokenReply}
            onReplaySpoken={handleReplaySpoken}
            parserMode={parserMode}
            onParserModeChange={handleParserModeChange}
            onProcessUtterance={handleProcessUtterance}
            onSelectAmbiguousCustomer={handleSelectAmbiguousCustomer}
            onUpdateNewCustomer={handleUpdateNewCustomer}
            onUpdateUnknownRate={handleUpdateUnknownRate}
            onUpdateLineQty={handleUpdateLineQty}
            onRemoveLine={handleRemoveLine}
            onUpdatePayment={handleUpdatePayment}
            onUpdateDraftNote={handleUpdateDraftNote}
            onUpdateTransactionNote={handleUpdateTransactionNote}
            onConfirmDraft={() => handleConfirmDraft()}
            onCancelDraft={() => {
              setDraft(null);
              setWarningBanner(null);
              speak('Draft cancel kar diya.');
            }}
            onDraftRestockFromAlerts={handleDraftRestockFromAlerts}
            onDismissLowStockAlerts={() => setLowStockAlerts([])}
            onUpdateRestockOrderQty={handleUpdateRestockOrderQty}
            onRemoveRestockItem={handleRemoveRestockItem}
            onAssignRestockSupplier={handleAssignRestockSupplier}
            onMarkRestockSupplierSent={handleMarkRestockSupplierSent}
            onReceiveRestockSupplierGroup={handleReceiveRestockSupplierGroup}
            onCancelRestockDraft={() => {
              setRestockDraft(null);
              speak('Restock order draft cancel kar diya.');
            }}
            lastSavedTx={syncedLastSavedTx}
            undoSecondsLeft={undoSecondsLeft}
            onUndoLastBill={handleUndoLastBill}
            recentTransactions={transactions}
            hasGeminiKey={hasGeminiKey}
          />
        ) : activeTab === 'khata' ? (
          <KhataTab
            shopName={activeShopName}
            customers={customers}
            transactions={transactions}
            filterCustomerId={filterCustomerId}
            onClearFilterCustomer={() => setFilterCustomerId(null)}
            onSettlePayment={async (customer, amt) => {
              try {
                await settleCustomerUdhaarCloud(userProfile.shopId, customer, amt);
                speak(`${customer.name} ka ${amt} rupaye jama ho gaya.`);
              } catch (err) {
                setWarningBanner(err instanceof Error ? err.message : 'Failed to settle payment.');
              }
            }}
            onAddCustomer={async (data) => {
              try {
                await addCustomerCloud(userProfile.shopId, data);
                speak(`${data.name} customer list mein save ho gaye.`);
              } catch (err) {
                setWarningBanner(err instanceof Error ? err.message : 'Failed to save customer.');
              }
            }}
            onUpdateTransactionNote={handleUpdateTransactionNote}
          />
        ) : (
          <GallaStockTab
            shopName={activeShopName}
            todayStats={todayStats}
            items={items}
            suppliers={suppliers}
            isOwner={isOwner}
            onQuickRestock={async (item, qty) => {
              try {
                await restockItemCloud(userProfile.shopId, item, qty);
                speak(`${item.name} mein ${qty} ${item.unit} stock add ho gaya.`);
              } catch (err) {
                setWarningBanner(err instanceof Error ? err.message : 'Failed to update stock.');
              }
            }}
            onAddItem={async (data) => {
              try {
                await addItemCloud(userProfile.shopId, firebaseUser.uid, data);
                speak(`${data.name} inventory mein add ho gaya.`);
              } catch (err) {
                setWarningBanner(err instanceof Error ? err.message : 'Failed to add item.');
              }
            }}
            onAddSupplier={async (data) => {
              try {
                await addSupplierCloud(userProfile.shopId, data);
                speak(`${data.name} supplier list mein save ho gaya.`);
              } catch (err) {
                setWarningBanner(err instanceof Error ? err.message : 'Failed to add supplier.');
              }
            }}
          />
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          if (tab !== 'khata') setFilterCustomerId(null);
        }}
        lowStockCount={lowStockCount}
      />

      <ShopTeamModal
        open={teamModalOpen}
        onClose={() => setTeamModalOpen(false)}
        shop={shop}
        profile={userProfile}
        members={members}
        onRotateInviteCode={async () => {
          if (!shop || !firebaseUser) return;
          await rotateShopInviteCode({
            shopId: shop.id,
            shopName: shop.name,
            ownerUid: firebaseUser.uid,
            oldCode: shop.inviteCode,
          });
        }}
        onRemoveWorker={async (workerUid) => {
          if (!shop) return;
          await removeShopWorker(shop.id, workerUid);
        }}
        onLeaveShop={async () => {
          if (!shop || !firebaseUser || !userProfile) return;
          await leaveShopAsWorker(shop.id, firebaseUser.uid, userProfile.displayName);
          setShop(null);
          setMembers([]);
          setUserProfile((prev) =>
            prev ? { ...prev, shopId: '', shopName: '', role: 'none' } : null
          );
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BolBahiApp />
    </ErrorBoundary>
  );
}
