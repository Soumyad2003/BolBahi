import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  CustomerDoc,
  DraftBill,
  ItemDoc,
  LowStockAlertItem,
  ShopDoc,
  ShopMemberDoc,
  SupplierDoc,
  TransactionDoc,
  TransactionLineItem,
  UndoBillPayload,
  UserProfileDoc,
} from '../../shared/types';
import {
  draftNeedsNewCustomerDetails,
  getTodayDateKey,
  makeDocId,
  normalizeTransactionNote,
  suggestCustomerVoiceAliases,
  validateNewUdhaarCustomerInput,
} from '../../shared/shopUtils';
import { computeLowStockAlertsAfterSale } from '../../shared/restockMath';
import {
  generateShopId,
  generateShopInviteCode,
  normalizeInviteCode,
  normalizeUsername,
} from '../utils/authHelpers';
import { db, handleFirestoreError, OperationType } from './config';

function roundMoney(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function timestampToMs(val: unknown): number | undefined {
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as Timestamp).toMillis === 'function'
  ) {
    return (val as Timestamp).toMillis();
  }
  return undefined;
}

function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

/**
 * Races a Firestore write promise against offline status / brief network stall.
 * With persistentLocalCache enabled, Firestore writes to IndexedDB immediately so
 * local snapshots update right away and automatically sync on reconnect.
 */
async function commitOfflineSafe(
  writePromise: Promise<void>,
  operationType: OperationType,
  path: string
): Promise<{ queuedOffline: boolean }> {
  // Always observe late rejections so background reconnect failures never become unhandled
  let settled = false;
  const observed = writePromise.then(
    () => {
      settled = true;
      return { queuedOffline: false };
    },
    (err) => {
      if (settled) {
        console.error(`[BolBahi] Deferred Firestore sync error (${operationType} ${path}):`, err);
        return { queuedOffline: true };
      }
      settled = true;
      handleFirestoreError(err, operationType, path);
    }
  );

  // If browser is definitely offline, wait a short tick for any immediate local error, then return queuedOffline
  const timeoutMs = isBrowserOnline() ? 3000 : 80;

  return new Promise<{ queuedOffline: boolean }>((resolve, reject) => {
    const onOffline = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ queuedOffline: true });
    };

    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve({ queuedOffline: true });
          }, timeoutMs)
        : null;

    const cleanup = () => {
      if (timer !== null && typeof window !== 'undefined') {
        window.clearTimeout(timer);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('offline', onOffline);
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('offline', onOffline, { once: true });
    }

    observed.then(
      (res) => {
        cleanup();
        resolve(res);
      },
      (err) => {
        cleanup();
        reject(err);
      }
    );
  });
}

function cacheUserProfileLocal(profile: UserProfileDoc): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`bolbahi_profile_${profile.uid}`, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

function readCachedUserProfileLocal(uid: string): UserProfileDoc | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`bolbahi_profile_${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserProfileDoc>;
    if (!parsed || parsed.uid !== uid) return null;
    return {
      uid,
      username: String(parsed.username ?? ''),
      displayName: String(parsed.displayName ?? 'Shop Member'),
      shopId: String(parsed.shopId ?? ''),
      shopName: String(parsed.shopName ?? ''),
      role: (parsed.role === 'owner' || parsed.role === 'worker'
        ? parsed.role
        : 'none') as UserProfileDoc['role'],
    };
  } catch {
    return null;
  }
}

export function clearCachedUserProfileLocal(uid: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`bolbahi_profile_${uid}`);
  } catch {
    // Ignore storage errors
  }
}

export async function getUserProfile(uid: string): Promise<UserProfileDoc | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    const profile: UserProfileDoc = {
      uid: String(data.uid ?? uid),
      username: String(data.username ?? ''),
      displayName: String(data.displayName ?? 'Shop Member'),
      shopId: String(data.shopId ?? ''),
      shopName: String(data.shopName ?? ''),
      role: (data.role === 'owner' || data.role === 'worker'
        ? data.role
        : 'none') as UserProfileDoc['role'],
    };
    cacheUserProfileLocal(profile);
    return profile;
  } catch (err) {
    if (!isBrowserOnline()) {
      const cached = readCachedUserProfileLocal(uid);
      if (cached) return cached;
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

const pendingProfileEnsures = new Map<string, Promise<UserProfileDoc>>();

export async function ensureBaseUserProfile(params: {
  uid: string;
  username: string;
  displayName: string;
}): Promise<UserProfileDoc> {
  const inflight = pendingProfileEnsures.get(params.uid);
  if (inflight) return inflight;

  const task = (async (): Promise<UserProfileDoc> => {
    const existing = await getUserProfile(params.uid);
    if (existing) return existing;

    const cleanUsername = normalizeUsername(params.username);
    const cleanDisplayName = params.displayName.trim().slice(0, 80) || cleanUsername;
    const path = `users/${params.uid}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', params.uid), {
        uid: params.uid,
        username: cleanUsername,
        displayName: cleanDisplayName,
        shopId: '',
        shopName: '',
        role: 'none',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return {
        uid: params.uid,
        username: cleanUsername,
        displayName: cleanDisplayName,
        shopId: '',
        shopName: '',
        role: 'none',
      };
    } catch (err) {
      const concurrent = await getUserProfile(params.uid).catch(() => null);
      if (concurrent) return concurrent;
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  })();

  pendingProfileEnsures.set(params.uid, task);
  try {
    return await task;
  } finally {
    pendingProfileEnsures.delete(params.uid);
  }
}

export async function clearUserShopReference(uid: string, displayName: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), {
      displayName: displayName.trim().slice(0, 80) || 'Shop Member',
      shopId: '',
      shopName: '',
      role: 'none',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createShopWithOwner(params: {
  uid: string;
  username: string;
  displayName: string;
  shopName: string;
}): Promise<{ profile: UserProfileDoc; shop: ShopDoc }> {
  const cleanShopName = params.shopName.trim().slice(0, 120) || 'My Kirana Shop';
  const cleanUsername = normalizeUsername(params.username);
  const cleanDisplayName = params.displayName.trim().slice(0, 80) || cleanUsername;
  const shopId = generateShopId(cleanShopName);
  const inviteCode = generateShopInviteCode();

  const existingProfile = await getUserProfile(params.uid);

  // Batch 1: Atomically create shop, owner membership, invite code lookup, and user profile
  try {
    const batch = writeBatch(db);
    const shopRef = doc(db, 'shops', shopId);
    const memberRef = doc(db, 'shops', shopId, 'members', params.uid);
    const codeRef = doc(db, 'shopJoinCodes', inviteCode);
    const userRef = doc(db, 'users', params.uid);

    batch.set(shopRef, {
      name: cleanShopName,
      ownerUid: params.uid,
      inviteCode,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(memberRef, {
      uid: params.uid,
      username: existingProfile?.username || cleanUsername,
      displayName: cleanDisplayName,
      role: 'owner',
      joinCode: '',
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(codeRef, {
      shopId,
      shopName: cleanShopName,
      ownerUid: params.uid,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (existingProfile) {
      batch.update(userRef, {
        displayName: cleanDisplayName,
        shopId,
        shopName: cleanShopName,
        role: 'owner',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(userRef, {
        uid: params.uid,
        username: cleanUsername,
        displayName: cleanDisplayName,
        shopId,
        shopName: cleanShopName,
        role: 'owner',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `shops/${shopId}`);
  }

  // Batch 2: Create the built-in Walk-in Customer record so cash/UPI counter bills work immediately
  try {
    const walkInId = makeDocId(shopId, 'walk-in');
    const batch = writeBatch(db);
    batch.set(doc(db, 'shops', shopId, 'customers', walkInId), {
      shopId,
      slug: 'walk-in',
      name: 'Walk-in Customer',
      aliases: ['cash', 'walk-in', 'walk in', 'customer'],
      phone: '',
      udhaarBalance: 0,
      lastPaymentDaysAgo: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `shops/${shopId}/customers`);
  }

  return {
    profile: {
      uid: params.uid,
      username: existingProfile?.username || cleanUsername,
      displayName: cleanDisplayName,
      shopId,
      shopName: cleanShopName,
      role: 'owner',
    },
    shop: {
      id: shopId,
      name: cleanShopName,
      ownerUid: params.uid,
      inviteCode,
    },
  };
}

export async function joinShopWithInviteCode(params: {
  uid: string;
  username: string;
  displayName: string;
  inviteCode: string;
}): Promise<{ profile: UserProfileDoc; shopId: string; shopName: string }> {
  const cleanCode = normalizeInviteCode(params.inviteCode);
  const cleanUsername = normalizeUsername(params.username);
  const cleanDisplayName = params.displayName.trim().slice(0, 80) || cleanUsername;

  let codeSnap;
  try {
    codeSnap = await getDoc(doc(db, 'shopJoinCodes', cleanCode));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `shopJoinCodes/${cleanCode}`);
  }

  if (!codeSnap.exists()) {
    throw new Error('Shop Invite Code not found. Ask your shop owner for the latest code.');
  }

  const codeData = codeSnap.data();
  if (!codeData.active) {
    throw new Error(
      'This Shop Invite Code is no longer active. Ask your shop owner for the new code.'
    );
  }

  const shopId = String(codeData.shopId ?? '');
  const shopName = String(codeData.shopName ?? 'Kirana Shop');
  if (!shopId) {
    throw new Error('Invalid invite code record.');
  }

  let existingMemberSnap;
  try {
    existingMemberSnap = await getDoc(doc(db, 'shops', shopId, 'members', params.uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `shops/${shopId}/members/${params.uid}`);
  }

  const existingProfile = await getUserProfile(params.uid);
  const effectiveUsername = existingProfile?.username || cleanUsername;
  const effectiveRole: 'owner' | 'worker' =
    existingMemberSnap.exists() && existingMemberSnap.data().role === 'owner' ? 'owner' : 'worker';

  try {
    const batch = writeBatch(db);
    const memberRef = doc(db, 'shops', shopId, 'members', params.uid);
    const userRef = doc(db, 'users', params.uid);

    if (!existingMemberSnap.exists()) {
      batch.set(memberRef, {
        uid: params.uid,
        username: effectiveUsername,
        displayName: cleanDisplayName,
        role: 'worker',
        joinCode: cleanCode,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (existingProfile) {
      batch.update(userRef, {
        displayName: cleanDisplayName,
        shopId,
        shopName,
        role: effectiveRole,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(userRef, {
        uid: params.uid,
        username: effectiveUsername,
        displayName: cleanDisplayName,
        shopId,
        shopName,
        role: effectiveRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `shops/${shopId}/members/${params.uid}`);
  }

  return {
    profile: {
      uid: params.uid,
      username: effectiveUsername,
      displayName: cleanDisplayName,
      shopId,
      shopName,
      role: effectiveRole,
    },
    shopId,
    shopName,
  };
}

export async function rotateShopInviteCode(params: {
  shopId: string;
  shopName: string;
  ownerUid: string;
  oldCode: string;
}): Promise<string> {
  const newCode = generateShopInviteCode();
  const path = `shops/${params.shopId}`;
  try {
    const batch = writeBatch(db);
    if (params.oldCode) {
      batch.delete(doc(db, 'shopJoinCodes', params.oldCode));
    }
    batch.update(doc(db, 'shops', params.shopId), {
      inviteCode: newCode,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'shopJoinCodes', newCode), {
      shopId: params.shopId,
      shopName: params.shopName,
      ownerUid: params.ownerUid,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return newCode;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeShopWorker(shopId: string, workerUid: string): Promise<void> {
  const path = `shops/${shopId}/members/${workerUid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'shops', shopId, 'members', workerUid));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function leaveShopAsWorker(
  shopId: string,
  workerUid: string,
  displayName: string
): Promise<void> {
  const path = `shops/${shopId}/members/${workerUid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'shops', shopId, 'members', workerUid));
    batch.update(doc(db, 'users', workerUid), {
      displayName: displayName.trim().slice(0, 80) || 'Shop Member',
      shopId: '',
      shopName: '',
      role: 'none',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeToShopData(params: {
  shopId: string;
  uid: string;
  onShop: (shop: ShopDoc | null) => void;
  onMembers: (members: ShopMemberDoc[]) => void;
  onMembershipRevoked: () => void;
  onSuppliers: (suppliers: SupplierDoc[]) => void;
  onItems: (items: ItemDoc[]) => void;
  onCustomers: (customers: CustomerDoc[]) => void;
  onTransactions: (transactions: TransactionDoc[]) => void;
  onError: (err: unknown) => void;
}): Unsubscribe {
  const { shopId, uid } = params;
  const unsubs: Unsubscribe[] = [];
  let revoked = false;

  const triggerRevoked = () => {
    if (revoked) return;
    revoked = true;
    params.onMembershipRevoked();
  };

  unsubs.push(
    onSnapshot(
      doc(db, 'shops', shopId, 'members', uid),
      (snap) => {
        // Never revoke membership based solely on an offline cache miss
        if (!snap.exists() && !snap.metadata.fromCache) {
          triggerRevoked();
        }
      },
      (err) => params.onError(err)
    )
  );

  unsubs.push(
    onSnapshot(
      doc(db, 'shops', shopId),
      (snap) => {
        if (!snap.exists()) {
          params.onShop(null);
          return;
        }
        const d = snap.data();
        params.onShop({
          id: snap.id,
          name: String(d.name ?? 'Kirana Shop'),
          ownerUid: String(d.ownerUid ?? ''),
          inviteCode: String(d.inviteCode ?? ''),
        });
      },
      (err) => {
        if (!revoked) params.onError(err);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'shops', shopId, 'members'), limit(50)),
      (snap) => {
        const list: ShopMemberDoc[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              uid: String(d.uid ?? docSnap.id),
              username: String(d.username ?? ''),
              displayName: String(d.displayName ?? 'Member'),
              role: (d.role === 'owner' ? 'owner' : 'worker') as 'owner' | 'worker',
              joinCode: String(d.joinCode ?? ''),
              joinedAtMs: timestampToMs(d.joinedAt),
            };
          })
          .sort((a, b) => {
            if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
            return (a.joinedAtMs ?? 0) - (b.joinedAtMs ?? 0);
          });
        params.onMembers(list);
      },
      (err) => {
        if (!revoked) params.onError(err);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'shops', shopId, 'suppliers'),
        where('shopId', '==', shopId),
        limit(50)
      ),
      (snap) => {
        const list: SupplierDoc[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              ownerId: shopId,
              shopId,
              slug: String(d.slug ?? ''),
              name: String(d.name ?? ''),
              phone: String(d.phone ?? ''),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name));
        params.onSuppliers(list);
      },
      (err) => {
        if (!revoked) params.onError(err);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'shops', shopId, 'items'), where('shopId', '==', shopId), limit(250)),
      (snap) => {
        const list: ItemDoc[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              ownerId: shopId,
              shopId,
              createdByUid: String(d.createdByUid ?? ''),
              slug: String(d.slug ?? ''),
              name: String(d.name ?? ''),
              aliases: Array.isArray(d.aliases) ? d.aliases.map(String) : [],
              unit: String(d.unit ?? 'pc'),
              price: Number(d.price ?? 0),
              gstPercent: Number(d.gstPercent ?? 0),
              stock: Number(d.stock ?? 0),
              reorderThreshold: Number(d.reorderThreshold ?? 5),
              supplierId: String(d.supplierId ?? ''),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name));
        params.onItems(list);
      },
      (err) => {
        if (!revoked) params.onError(err);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'shops', shopId, 'customers'),
        where('shopId', '==', shopId),
        limit(250)
      ),
      (snap) => {
        const list: CustomerDoc[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              ownerId: shopId,
              shopId,
              slug: String(d.slug ?? ''),
              name: String(d.name ?? ''),
              aliases: Array.isArray(d.aliases) ? d.aliases.map(String) : [],
              phone: String(d.phone ?? ''),
              udhaarBalance: Number(d.udhaarBalance ?? 0),
              lastPaymentDaysAgo: Number(d.lastPaymentDaysAgo ?? 0),
            };
          })
          .sort((a, b) => b.udhaarBalance - a.udhaarBalance || a.name.localeCompare(b.name));
        params.onCustomers(list);
      },
      (err) => {
        if (!revoked) params.onError(err);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'shops', shopId, 'transactions'),
        where('shopId', '==', shopId),
        limit(120)
      ),
      { includeMetadataChanges: true },
      (snap) => {
        const list: TransactionDoc[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              ownerId: shopId,
              shopId,
              createdByUid: String(d.createdByUid ?? ''),
              createdByName: String(d.createdByName ?? ''),
              customerId: String(d.customerId ?? ''),
              customerName: String(d.customerName ?? ''),
              customerPhone: String(d.customerPhone ?? ''),
              transcript: String(d.transcript ?? ''),
              items: Array.isArray(d.items) ? (d.items as TransactionLineItem[]) : [],
              total: Number(d.total ?? 0),
              gstIncluded: Number(d.gstIncluded ?? 0),
              cashPaid: Number(d.cashPaid ?? 0),
              upiPaid: Number(d.upiPaid ?? 0),
              newUdhaar: Number(d.newUdhaar ?? 0),
              changeToReturn: Number(d.changeToReturn ?? 0),
              parserSource: (d.parserSource === 'gemini' || d.parserSource === 'pre-router'
                ? d.parserSource
                : 'fallback') as TransactionDoc['parserSource'],
              dateKey: String(d.dateKey ?? getTodayDateKey()),
              note: typeof d.note === 'string' ? d.note : '',
              status: 'confirmed' as const,
              createdAtMs: timestampToMs(d.createdAt) ?? Date.now(),
              pendingSync: docSnap.metadata.hasPendingWrites,
            };
          })
          .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
        params.onTransactions(list);
      },
      (err) => {
        if (!revoked) params.onError(err);
      }
    )
  );

  return () => {
    for (const unsub of unsubs) {
      unsub();
    }
  };
}

export async function confirmDraftBillCloud(params: {
  shopId: string;
  actorUid: string;
  actorName: string;
  draft: DraftBill;
  catalogItems: ItemDoc[];
  customers: CustomerDoc[];
  suppliers: SupplierDoc[];
}): Promise<{
  transaction: TransactionDoc;
  undoPayload: UndoBillPayload;
  lowStockAlerts: LowStockAlertItem[];
  savedOffline: boolean;
}> {
  const { shopId, actorUid, actorName, draft, catalogItems, customers, suppliers } = params;
  const nowMs = Date.now();
  const dateKey = getTodayDateKey(new Date(nowMs));

  const needsNewCustomer = draftNeedsNewCustomerDetails(draft);
  const existingCustomer =
    customers.find((c) => c.id === draft.customerId) ||
    customers.find((c) => c.slug === 'walk-in') ||
    customers[0];

  if (!needsNewCustomer && !existingCustomer) {
    throw new Error('Customer record not found in shop ledger. Add a customer in Khata first.');
  }

  let validatedNewCustomer: { cleanName: string; cleanPhone: string } | null = null;
  if (needsNewCustomer) {
    const check = validateNewUdhaarCustomerInput(
      draft.pendingNewCustomerName ?? '',
      draft.pendingNewCustomerPhone ?? ''
    );
    if (!check.valid) {
      throw new Error(check.error || 'Confirm customer name and 10-digit phone to save udhaar.');
    }
    validatedNewCustomer = { cleanName: check.cleanName, cleanPhone: check.cleanPhone };
  }

  const defaultSupplierId = suppliers[0]?.id ?? '';
  const txId = `tx_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
  const safeActorName = actorName.trim().slice(0, 80) || 'Shop Member';

  const stockRestores: UndoBillPayload['stockRestores'] = [];
  const createdItemIds: string[] = [];
  const txItems: TransactionLineItem[] = [];
  const stockDeductionById = new Map<string, number>();

  const batch = writeBatch(db);

  for (const row of draft.items.slice(0, 30)) {
    let resolvedItemId = row.itemId;
    const cleanSlug =
      row.slug.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60) || `item-${nowMs}`;

    if (row.isUnknown && row.saveToCatalog && row.unitPrice > 0) {
      const newDocId = makeDocId(shopId, `${cleanSlug}_${nowMs.toString(36).slice(-4)}`);
      resolvedItemId = newDocId;
      createdItemIds.push(newDocId);
      const rawAlias = row.rawName.trim().toLowerCase().slice(0, 60);
      const aliases = Array.from(new Set([rawAlias, cleanSlug].filter((a) => a.length >= 1))).slice(
        0,
        15
      );
      batch.set(doc(db, 'shops', shopId, 'items', newDocId), {
        shopId,
        slug: cleanSlug,
        name: row.name.trim().slice(0, 120) || cleanSlug,
        aliases,
        unit: row.unit.trim().slice(0, 24) || 'pc',
        price: roundMoney(row.unitPrice),
        gstPercent: 0,
        stock: 10,
        reorderThreshold: 5,
        supplierId: defaultSupplierId,
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (row.itemId) {
      const prevDeducted = stockDeductionById.get(row.itemId) ?? 0;
      stockDeductionById.set(row.itemId, roundMoney(prevDeducted + row.qty));
    }

    txItems.push({
      itemId: resolvedItemId,
      slug: cleanSlug,
      name: row.name.slice(0, 120),
      qty: roundMoney(row.qty),
      unit: row.unit.slice(0, 24),
      unitPrice: roundMoney(row.unitPrice),
      gstPercent: row.gstPercent,
      lineTotal: roundMoney(row.lineTotal),
      gstIncluded: roundMoney(row.gstIncluded),
    });
  }

  for (const [itemId, deducted] of stockDeductionById.entries()) {
    const catalogItem = catalogItems.find((ci) => ci.id === itemId);
    if (!catalogItem) continue;
    stockRestores.push({ itemId, prevStock: catalogItem.stock });
    const nextStock = Math.max(0, roundMoney(catalogItem.stock - deducted));
    batch.update(doc(db, 'shops', shopId, 'items', itemId), {
      stock: nextStock,
      updatedAt: serverTimestamp(),
    });
  }

  let txCustomerId = '';
  let txCustomerName = 'Walk-in Customer';
  let txCustomerPhone = '';
  let prevUdhaarBalance = 0;
  let prevLastPaymentDaysAgo = 0;
  let createdCustomerId: string | null = null;

  if (needsNewCustomer && validatedNewCustomer) {
    const baseSlug =
      validatedNewCustomer.cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48) || 'customer';
    const uniqueSlug = `${baseSlug}-${nowMs.toString(36).slice(-4)}`;
    const newCustomerId = makeDocId(shopId, uniqueSlug);
    const { prefilled } = suggestCustomerVoiceAliases(validatedNewCustomer.cleanName);
    const normalizedAliases = Array.from(
      new Set(
        [
          ...prefilled,
          validatedNewCustomer.cleanName.toLowerCase(),
          validatedNewCustomer.cleanName.toLowerCase().split(' ')[0] ?? '',
        ]
          .map((a) => a.trim().toLowerCase().slice(0, 60))
          .filter((a) => a.length >= 1)
      )
    ).slice(0, 15);

    batch.set(doc(db, 'shops', shopId, 'customers', newCustomerId), {
      shopId,
      slug: uniqueSlug,
      name: validatedNewCustomer.cleanName,
      aliases: normalizedAliases,
      phone: validatedNewCustomer.cleanPhone,
      udhaarBalance: Math.max(0, roundMoney(draft.newUdhaar)),
      lastPaymentDaysAgo: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    txCustomerId = newCustomerId;
    txCustomerName = validatedNewCustomer.cleanName;
    txCustomerPhone = validatedNewCustomer.cleanPhone;
    prevUdhaarBalance = 0;
    prevLastPaymentDaysAgo = 0;
    createdCustomerId = newCustomerId;
  } else {
    const customer = existingCustomer!;
    const isWalkInRecord = customer.slug === 'walk-in';
    const nextUdhaar = isWalkInRecord
      ? 0
      : Math.max(0, roundMoney(customer.udhaarBalance + draft.newUdhaar));
    const nextLastPaymentDaysAgo =
      draft.cashPaid > 0 || draft.upiPaid > 0 ? 0 : customer.lastPaymentDaysAgo;

    batch.update(doc(db, 'shops', shopId, 'customers', customer.id), {
      udhaarBalance: nextUdhaar,
      lastPaymentDaysAgo: nextLastPaymentDaysAgo,
      updatedAt: serverTimestamp(),
    });

    txCustomerId = customer.id;
    txCustomerName = isWalkInRecord ? 'Walk-in Customer' : customer.name.slice(0, 120);
    txCustomerPhone =
      !isWalkInRecord && /^[0-9]{10,15}$/.test(customer.phone) ? customer.phone : '';
    prevUdhaarBalance = customer.udhaarBalance;
    prevLastPaymentDaysAgo = customer.lastPaymentDaysAgo;
  }

  const cleanTranscript = (draft.transcript || 'Counter bill').trim().slice(0, 1000);
  const cleanNote = normalizeTransactionNote(draft.note);

  batch.set(doc(db, 'shops', shopId, 'transactions', txId), {
    shopId,
    createdByUid: actorUid,
    createdByName: safeActorName,
    customerId: txCustomerId,
    customerName: txCustomerName.slice(0, 120),
    customerPhone: txCustomerPhone,
    transcript: cleanTranscript,
    items: txItems,
    total: roundMoney(draft.total),
    gstIncluded: roundMoney(draft.gstIncluded),
    cashPaid: roundMoney(draft.cashPaid),
    upiPaid: roundMoney(draft.upiPaid),
    newUdhaar: roundMoney(draft.newUdhaar),
    changeToReturn: roundMoney(draft.changeToReturn),
    parserSource: draft.parserSource,
    dateKey,
    note: cleanNote,
    status: 'confirmed',
    createdAt: serverTimestamp(),
  });

  const { queuedOffline: savedOffline } = await commitOfflineSafe(
    batch.commit(),
    OperationType.WRITE,
    `shops/${shopId}/transactions/${txId}`
  );

  const lowStockAlerts = computeLowStockAlertsAfterSale(
    draft.items.slice(0, 30).map((row) => ({ itemId: row.itemId, qty: row.qty })),
    catalogItems
  );

  const transaction: TransactionDoc = {
    id: txId,
    ownerId: shopId,
    shopId,
    createdByUid: actorUid,
    createdByName: safeActorName,
    customerId: txCustomerId,
    customerName: txCustomerName.slice(0, 120),
    customerPhone: txCustomerPhone,
    transcript: cleanTranscript,
    items: txItems,
    total: roundMoney(draft.total),
    gstIncluded: roundMoney(draft.gstIncluded),
    cashPaid: roundMoney(draft.cashPaid),
    upiPaid: roundMoney(draft.upiPaid),
    newUdhaar: roundMoney(draft.newUdhaar),
    changeToReturn: roundMoney(draft.changeToReturn),
    parserSource: draft.parserSource,
    dateKey,
    note: cleanNote,
    status: 'confirmed',
    createdAtMs: nowMs,
    pendingSync: savedOffline,
  };

  return {
    transaction,
    undoPayload: {
      transactionId: txId,
      customerId: txCustomerId,
      prevUdhaarBalance,
      prevLastPaymentDaysAgo,
      stockRestores,
      createdItemIds,
      createdCustomerId,
    },
    lowStockAlerts,
    savedOffline,
  };
}

export async function updateTransactionNoteCloud(
  shopId: string,
  transactionId: string,
  rawNote: string
): Promise<string> {
  const cleanNote = normalizeTransactionNote(rawNote);
  const path = `shops/${shopId}/transactions/${transactionId}`;
  await commitOfflineSafe(
    updateDoc(doc(db, 'shops', shopId, 'transactions', transactionId), {
      note: cleanNote,
    }),
    OperationType.UPDATE,
    path
  );
  return cleanNote;
}

export async function undoTransactionCloud(
  shopId: string,
  payload: UndoBillPayload,
  isOwner = false
): Promise<void> {
  const path = `shops/${shopId}/transactions/${payload.transactionId}`;
  const batch = writeBatch(db);
  batch.delete(doc(db, 'shops', shopId, 'transactions', payload.transactionId));
  for (const restore of payload.stockRestores) {
    batch.update(doc(db, 'shops', shopId, 'items', restore.itemId), {
      stock: Math.max(0, roundMoney(restore.prevStock)),
      updatedAt: serverTimestamp(),
    });
  }
  for (const createdId of payload.createdItemIds) {
    batch.delete(doc(db, 'shops', shopId, 'items', createdId));
  }
  if (payload.createdCustomerId) {
    if (isOwner) {
      batch.delete(doc(db, 'shops', shopId, 'customers', payload.createdCustomerId));
    } else {
      batch.update(doc(db, 'shops', shopId, 'customers', payload.createdCustomerId), {
        udhaarBalance: 0,
        lastPaymentDaysAgo: 0,
        updatedAt: serverTimestamp(),
      });
    }
  } else {
    batch.update(doc(db, 'shops', shopId, 'customers', payload.customerId), {
      udhaarBalance: Math.max(0, roundMoney(payload.prevUdhaarBalance)),
      lastPaymentDaysAgo: payload.prevLastPaymentDaysAgo,
      updatedAt: serverTimestamp(),
    });
  }
  await commitOfflineSafe(batch.commit(), OperationType.DELETE, path);
}

export async function settleCustomerUdhaarCloud(
  shopId: string,
  customer: CustomerDoc,
  amountReceived: number
): Promise<void> {
  const path = `shops/${shopId}/customers/${customer.id}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'shops', shopId, 'customers', customer.id), {
    udhaarBalance: Math.max(0, roundMoney(customer.udhaarBalance - amountReceived)),
    lastPaymentDaysAgo: 0,
    updatedAt: serverTimestamp(),
  });
  await commitOfflineSafe(batch.commit(), OperationType.UPDATE, path);
}

export async function addCustomerCloud(
  shopId: string,
  params: { name: string; phone: string; aliases: string[] }
): Promise<void> {
  const nowMs = Date.now();
  const cleanName = params.name.trim().slice(0, 120);
  const digitsOnly = params.phone.replace(/[^0-9]/g, '').slice(0, 15);
  const safePhone = digitsOnly.length >= 10 ? digitsOnly : '';

  const baseSlug =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'customer';
  const uniqueSlug = `${baseSlug}-${nowMs.toString(36).slice(-4)}`;
  const docId = makeDocId(shopId, uniqueSlug);

  const normalizedAliases = Array.from(
    new Set(
      [
        ...params.aliases.map((a) => a.trim().toLowerCase()).filter(Boolean),
        cleanName.toLowerCase(),
        cleanName.toLowerCase().split(' ')[0] ?? '',
      ]
        .filter((a) => a.length >= 1)
        .map((a) => a.slice(0, 60))
    )
  ).slice(0, 15);

  const path = `shops/${shopId}/customers/${docId}`;
  const batch = writeBatch(db);
  batch.set(doc(db, 'shops', shopId, 'customers', docId), {
    shopId,
    slug: uniqueSlug,
    name: cleanName,
    aliases: normalizedAliases,
    phone: safePhone,
    udhaarBalance: 0,
    lastPaymentDaysAgo: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await commitOfflineSafe(batch.commit(), OperationType.CREATE, path);
}

export async function addItemCloud(
  shopId: string,
  actorUid: string,
  params: {
    name: string;
    unit: string;
    price: number;
    gstPercent: number;
    stock: number;
    reorderThreshold: number;
    supplierId: string;
    aliases: string[];
  }
): Promise<void> {
  const nowMs = Date.now();
  const cleanName = params.name.trim().slice(0, 120);
  const cleanUnit = params.unit.trim().slice(0, 24) || 'pc';
  const baseSlug =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'item';
  const uniqueSlug = `${baseSlug}-${nowMs.toString(36).slice(-4)}`;
  const docId = makeDocId(shopId, uniqueSlug);

  const normalizedAliases = Array.from(
    new Set(
      [
        ...params.aliases.map((a) => a.trim().toLowerCase()).filter(Boolean),
        cleanName.toLowerCase(),
        cleanName.toLowerCase().split(' ')[0] ?? '',
      ]
        .filter((a) => a.length >= 1)
        .map((a) => a.slice(0, 60))
    )
  ).slice(0, 15);

  const path = `shops/${shopId}/items/${docId}`;
  const batch = writeBatch(db);
  batch.set(doc(db, 'shops', shopId, 'items', docId), {
    shopId,
    slug: uniqueSlug,
    name: cleanName,
    aliases: normalizedAliases,
    unit: cleanUnit,
    price: Math.max(0, Math.min(100000, roundMoney(params.price))),
    gstPercent: Math.max(0, Math.min(28, roundMoney(params.gstPercent))),
    stock: Math.max(0, Math.min(100000, roundMoney(params.stock))),
    reorderThreshold: Math.max(0, Math.min(10000, roundMoney(params.reorderThreshold))),
    supplierId: params.supplierId.trim(),
    createdByUid: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await commitOfflineSafe(batch.commit(), OperationType.CREATE, path);
}

export async function addSupplierCloud(
  shopId: string,
  params: { name: string; phone: string }
): Promise<void> {
  const nowMs = Date.now();
  const cleanName = params.name.trim().slice(0, 120);
  const digitsOnly = params.phone.replace(/[^0-9]/g, '').slice(0, 15);
  if (digitsOnly.length < 10) {
    throw new Error('Supplier phone number must be at least 10 digits.');
  }

  const baseSlug =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'supplier';
  const uniqueSlug = `${baseSlug}-${nowMs.toString(36).slice(-4)}`;
  const docId = makeDocId(shopId, uniqueSlug);

  const path = `shops/${shopId}/suppliers/${docId}`;
  const batch = writeBatch(db);
  batch.set(doc(db, 'shops', shopId, 'suppliers', docId), {
    shopId,
    slug: uniqueSlug,
    name: cleanName,
    phone: digitsOnly,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await commitOfflineSafe(batch.commit(), OperationType.CREATE, path);
}

export async function restockItemCloud(
  shopId: string,
  item: ItemDoc,
  addedQty: number
): Promise<void> {
  if (addedQty <= 0) return;
  const path = `shops/${shopId}/items/${item.id}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'shops', shopId, 'items', item.id), {
    stock: Math.min(100000, roundMoney(item.stock + addedQty)),
    updatedAt: serverTimestamp(),
  });
  await commitOfflineSafe(batch.commit(), OperationType.UPDATE, path);
}

export async function restockItemsBatchCloud(
  shopId: string,
  entries: Array<{ item: ItemDoc; addedQty: number }>
): Promise<void> {
  if (entries.length === 0) return;
  const path = `shops/${shopId}/items`;
  const batch = writeBatch(db);
  for (const { item, addedQty } of entries) {
    if (addedQty <= 0) continue;
    batch.update(doc(db, 'shops', shopId, 'items', item.id), {
      stock: Math.min(100000, roundMoney(item.stock + addedQty)),
      updatedAt: serverTimestamp(),
    });
  }
  await commitOfflineSafe(batch.commit(), OperationType.UPDATE, path);
}
