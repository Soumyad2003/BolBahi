export type ParserSource = 'gemini' | 'pre-router' | 'fallback';
export type ParserMode = 'gemini' | 'offline';

export type VoiceIntent =
  | 'LOG_SALE'
  | 'EDIT_BILL'
  | 'CONFIRM_BILL'
  | 'CANCEL_BILL'
  | 'ORDER_RESTOCK'
  | 'QUERY_GALLA'
  | 'QUERY_RESTOCK'
  | 'QUERY_UDHAAR'
  | 'NOISE';

export type UserRole = 'owner' | 'worker' | 'none';

export interface UserProfileDoc {
  uid: string;
  username: string;
  displayName: string;
  shopId: string;
  shopName: string;
  role: UserRole;
}

export interface ShopDoc {
  id: string;
  name: string;
  ownerUid: string;
  inviteCode: string;
}

export interface ShopMemberDoc {
  uid: string;
  username: string;
  displayName: string;
  role: 'owner' | 'worker';
  joinCode: string;
  joinedAtMs?: number;
}

export interface SupplierDoc {
  id: string;
  ownerId: string;
  shopId?: string;
  slug: string;
  name: string;
  phone: string;
}

export interface ItemDoc {
  id: string;
  ownerId: string;
  shopId?: string;
  createdByUid?: string;
  slug: string;
  name: string;
  aliases: string[];
  unit: string;
  price: number;
  gstPercent: number;
  stock: number;
  reorderThreshold: number;
  supplierId: string;
}

export interface CustomerDoc {
  id: string;
  ownerId: string;
  shopId?: string;
  slug: string;
  name: string;
  aliases: string[];
  phone: string;
  udhaarBalance: number;
  lastPaymentDaysAgo: number;
}

export interface DraftLineItem {
  id: string;
  itemId: string | null;
  slug: string;
  rawName: string;
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  gstPercent: number;
  lineTotal: number;
  gstIncluded: number;
  isUnknown: boolean;
  rateMissing: boolean;
  saveToCatalog?: boolean;
  justUpdated?: boolean;
}

export interface DraftBill {
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  prevUdhaar: number;
  customerQuery: string;
  ambiguousCustomers: Array<{
    id: string;
    name: string;
    phone: string;
    udhaarBalance: number;
  }>;
  items: DraftLineItem[];
  total: number;
  gstIncluded: number;
  cashPaid: number;
  upiPaid: number;
  newUdhaar: number;
  changeToReturn: number;
  isUdhaar: boolean;
  isWalkIn?: boolean;
  pendingNewCustomerName?: string;
  pendingNewCustomerPhone?: string;
  note?: string;
  transcript: string;
  parserSource: ParserSource;
  editedFields?: string[];
}

export interface LowStockAlertItem {
  itemId: string;
  slug: string;
  name: string;
  unit: string;
  previousStock: number;
  remainingStock: number;
  reorderThreshold: number;
  suggestedOrderQty: number;
  supplierId: string;
}

export interface RestockDraftLine {
  itemId: string;
  slug: string;
  name: string;
  unit: string;
  currentStock: number;
  reorderThreshold: number;
  orderQty: number;
  supplierId: string;
  justUpdated?: boolean;
}

export interface RestockDraft {
  items: RestockDraftLine[];
  sourceTranscript: string;
  parserSource: ParserSource;
  sentSupplierIds: string[];
  createdAtMs: number;
}

export interface TransactionLineItem {
  itemId: string | null;
  slug: string;
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  gstPercent: number;
  lineTotal: number;
  gstIncluded: number;
}

export interface TransactionDoc {
  id: string;
  ownerId: string;
  shopId?: string;
  createdByUid?: string;
  createdByName?: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  transcript: string;
  items: TransactionLineItem[];
  total: number;
  gstIncluded: number;
  cashPaid: number;
  upiPaid: number;
  newUdhaar: number;
  changeToReturn: number;
  parserSource: ParserSource;
  dateKey: string;
  note?: string;
  status: 'confirmed';
  createdAtMs?: number;
  /** True while the transaction is saved locally in IndexedDB and waiting to sync to Firestore */
  pendingSync?: boolean;
}

export interface UndoBillPayload {
  transactionId: string;
  customerId: string;
  prevUdhaarBalance: number;
  prevLastPaymentDaysAgo: number;
  stockRestores: Array<{
    itemId: string;
    prevStock: number;
  }>;
  createdItemIds: string[];
  createdCustomerId?: string | null;
}

export interface ExtractedItem {
  rawName: string;
  matchedSlug: string | null;
  qty: number;
  unit: string | null;
  overridePrice: number | null;
  restockAction?: 'add' | 'set' | 'remove';
}

export interface ExtractedPayload {
  intent: VoiceIntent;
  customerQuery: string | null;
  items: ExtractedItem[];
  cashPaid: number | null;
  upiPaid: number | null;
  isUdhaar: boolean;
  confidence: number;
  ambiguityNote: string | null;
  useAlertDefaults?: boolean;
}

export interface TodayStats {
  totalSales: number;
  cashTotal: number;
  upiTotal: number;
  udhaarTotal: number;
  billCount: number;
}

export interface VoiceParseRequest {
  utterance: string;
  activeDraft: DraftBill | null;
  activeRestockDraft?: RestockDraft | null;
  lowStockAlertItems?: LowStockAlertItem[];
  items: ItemDoc[];
  customers: CustomerDoc[];
  suppliers: SupplierDoc[];
  todayStats: TodayStats;
  parserMode?: ParserMode;
}

export interface VoiceParseResponse {
  intent: VoiceIntent;
  parserSource: ParserSource;
  parserLabel: 'Gemini Flash-Lite' | '0-Token Local' | 'Offline Local' | 'Offline Fallback';
  draft: DraftBill | null;
  restockDraft?: RestockDraft | null;
  shouldCancelRestockDraft?: boolean;
  targetTab: 'counter' | 'khata' | 'galla';
  filterCustomerId: string | null;
  spokenReply: string;
  bannerMessage: string | null;
  bannerType: 'warning' | 'info' | 'success' | null;
  shouldConfirmActiveDraft: boolean;
  editedFields: string[];
  modelUsed?: string;
}
