import test from 'node:test';
import assert from 'node:assert/strict';
import type { CustomerDoc, ItemDoc, TodayStats } from '../../shared/types.ts';
import {
  levenshteinSimilarity,
  matchCatalogItem,
  matchCustomer,
  normalizeHinglishNumbers,
  resolveSelfCorrections,
  transliterateDevanagariToLatin,
} from './fuzzyMatch.ts';
import {
  applyEditToDraftBill,
  buildNewDraftBill,
  buildSpokenBillSummary,
  calculateMrpInclusiveGst,
  recalculateDraftTotals,
} from './billMath.ts';
import { runPreRouter } from './preRouter.ts';
import { parseWithLocalFallback } from './localFallbackParser.ts';
import { parseVoiceWithGeminiOrFallback } from '../services/geminiParser.ts';
import { toDevanagariHindiSpeech, toHinglishSpeech } from '../../shared/hindiSpeech.ts';
import { matchOfflineBillingIntent } from './intentMatcher.ts';
import {
  applyRestockCommandToDraft,
  buildPostConfirmLowStockSpeech,
  computeLowStockAlertsAfterSale,
  computeSuggestedRestockQty,
  getProjectedStockAfterDraft,
  groupRestockLinesBySupplier,
} from '../../shared/restockMath.ts';
import type { SupplierDoc } from '../../shared/types.ts';

const MOCK_SUPPLIERS: SupplierDoc[] = [
  { id: 'u_agarwal', ownerId: 'u', slug: 'agarwal', name: 'Agarwal Wholesale Distributors', phone: '9811223344' },
  { id: 'u_metro', ownerId: 'u', slug: 'metro', name: 'Metro FMCG Suppliers', phone: '9811556677' },
];

const MOCK_ITEMS: ItemDoc[] = [
  { id: 'u_atta', ownerId: 'u', slug: 'atta', name: 'Aashirvaad Atta', aliases: ['atta', 'aata', 'aashirvaad atta', 'ashirwad atta'], unit: 'kg', price: 52, gstPercent: 0, stock: 12, reorderThreshold: 10, supplierId: 'u_agarwal' },
  { id: 'u_tel', ownerId: 'u', slug: 'tel', name: 'Fortune Refined Oil', aliases: ['tel', 'oil', 'fortune tel', 'refined oil'], unit: 'L', price: 160, gstPercent: 5, stock: 6, reorderThreshold: 8, supplierId: 'u_agarwal' },
  { id: 'u_namak', ownerId: 'u', slug: 'namak', name: 'Tata Salt', aliases: ['namak', 'salt', 'tata namak', 'tata salt'], unit: 'pkt', price: 28, gstPercent: 0, stock: 25, reorderThreshold: 10, supplierId: 'u_metro' },
  { id: 'u_chawal', ownerId: 'u', slug: 'chawal', name: 'India Gate Basmati Rice', aliases: ['chawal', 'rice', 'basmati'], unit: 'kg', price: 95, gstPercent: 5, stock: 18, reorderThreshold: 10, supplierId: 'u_agarwal' },
  { id: 'u_surf', ownerId: 'u', slug: 'surf', name: 'Surf Excel Small', aliases: ['surf', 'chota surf', 'surf excel'], unit: 'pkt', price: 20, gstPercent: 18, stock: 14, reorderThreshold: 8, supplierId: 'u_metro' },
  { id: 'u_maggi', ownerId: 'u', slug: 'maggi', name: 'Maggi Noodles', aliases: ['maggi', 'maggie', 'noodles'], unit: 'pkt', price: 14, gstPercent: 12, stock: 5, reorderThreshold: 12, supplierId: 'u_metro' },
];

const MOCK_CUSTOMERS: CustomerDoc[] = [
  { id: 'u_rajesh', ownerId: 'u', slug: 'rajesh-sharma', name: 'Rajesh Sharma', aliases: ['sharma ji', 'sharma', 'rajesh'], phone: '9876543210', udhaarBalance: 420, lastPaymentDaysAgo: 18 },
  { id: 'u_vikram', ownerId: 'u', slug: 'vikram-sharma', name: 'Vikram Sharma', aliases: ['sharma ji', 'sharma', 'vikram'], phone: '9876543214', udhaarBalance: 150, lastPaymentDaysAgo: 10 },
  { id: 'u_walkin', ownerId: 'u', slug: 'walk-in', name: 'Walk-in Cash Customer', aliases: ['cash', 'walk-in', 'customer'], phone: '', udhaarBalance: 0, lastPaymentDaysAgo: 0 },
];

const MOCK_TODAY: TodayStats = {
  totalSales: 553,
  cashTotal: 212,
  upiTotal: 232,
  udhaarTotal: 109,
  billCount: 3,
};

test('Hinglish number normalization handles fractions, hundreds, and verbs correctly', () => {
  assert.equal(normalizeHinglishNumbers('panch kilo atta'), '5 kilo atta');
  assert.equal(normalizeHinglishNumbers('dhai sau cash diye'), '250 cash diye');
  assert.equal(normalizeHinglishNumbers('dedh kilo chawal'), '1.5 kilo chawal');
  assert.equal(normalizeHinglishNumbers('tel 155 rupaye kar do'), 'tel 155 rupaye kar do');
});

test('Levenshtein fuzzy matcher resolves Ashirwad aata -> Aashirvaad Atta (>= 0.72)', () => {
  assert.ok(levenshteinSimilarity('aata', 'atta') >= 0.72);
  const matched = matchCatalogItem('Ashirwad aata', null, MOCK_ITEMS);
  assert.equal(matched?.slug, 'atta');
});

test('Mid-sentence self-correction keeps last stated value', () => {
  const norm = normalizeHinglishNumbers('Atta 5 nahi 3 kilo hai');
  assert.equal(resolveSelfCorrections(norm), 'atta 3 kilo hai');
});

test('MRP-inclusive GST back-calculation never adds GST on top of bill total', () => {
  // Fortune oil: 2 * 160 = 320 at 5% MRP-inclusive => 320 - 320/1.05 = 15.24
  assert.equal(calculateMrpInclusiveGst(320, 5), 15.24);
  const draft = buildNewDraftBill({
    customerQuery: 'Rajesh Sharma',
    extractedItems: [
      { rawName: 'Aashirvaad atta', matchedSlug: 'atta', qty: 5, unit: 'kg', overridePrice: null },
      { rawName: 'Fortune tel', matchedSlug: 'tel', qty: 2, unit: 'L', overridePrice: null },
      { rawName: 'Tata namak', matchedSlug: 'namak', qty: 1, unit: 'pkt', overridePrice: null },
    ],
    cashPaid: 300,
    upiPaid: 0,
    isUdhaar: true,
    transcript: 'test',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });

  assert.equal(draft.total, 608);
  assert.equal(draft.gstIncluded, 15.24);
  assert.equal(draft.cashPaid, 300);
  assert.equal(draft.upiPaid, 0);
  assert.equal(draft.newUdhaar, 308);
  assert.equal(draft.changeToReturn, 0);
  assert.equal(draft.customerId, 'u_rajesh');
});

test('Overpayment calculates Baaki Wapas (changeToReturn) instead of negative udhaar', () => {
  const draft = buildNewDraftBill({
    customerQuery: 'Walk-in',
    extractedItems: [{ rawName: 'Tata namak', matchedSlug: 'namak', qty: 2, unit: 'pkt', overridePrice: null }],
    cashPaid: 100,
    upiPaid: 0,
    isUdhaar: false,
    transcript: '2 namak 100 cash',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(draft.total, 56);
  assert.equal(draft.newUdhaar, 0);
  assert.equal(draft.changeToReturn, 44);
});

test('Ambiguous Sharma ji returns both Rajesh Sharma and Vikram Sharma', () => {
  const res = matchCustomer('Sharma ji', MOCK_CUSTOMERS);
  assert.equal(res.matched, null);
  assert.equal(res.ambiguous.length, 2);

  const fallback = parseWithLocalFallback({
    utterance: 'Sharma ji ko 2 kilo chawal aur 1 Tata namak, 100 UPI kiya',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(fallback.upiPaid, 100);
  assert.equal(fallback.items.length, 2);

  const draft = buildNewDraftBill({
    customerQuery: fallback.customerQuery,
    extractedItems: fallback.items,
    cashPaid: fallback.cashPaid,
    upiPaid: fallback.upiPaid,
    isUdhaar: fallback.isUdhaar,
    transcript: 'Sharma ji ko 2 kilo chawal aur 1 Tata namak, 100 UPI kiya',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(draft.ambiguousCustomers.length, 2);
  assert.equal(draft.total, 218);
  assert.equal(draft.upiPaid, 100);
  assert.equal(draft.newUdhaar, 118);
  assert.match(buildSpokenBillSummary(draft), /Do Sharma ji hain/i);
});

test('Flow B voice edit updates price and recalculates total deterministically', () => {
  const baseDraft = buildNewDraftBill({
    customerQuery: 'Rajesh Sharma',
    extractedItems: [
      { rawName: 'Aashirvaad atta', matchedSlug: 'atta', qty: 5, unit: 'kg', overridePrice: null },
      { rawName: 'Fortune tel', matchedSlug: 'tel', qty: 2, unit: 'L', overridePrice: null },
      { rawName: 'Tata namak', matchedSlug: 'namak', qty: 1, unit: 'pkt', overridePrice: null },
    ],
    cashPaid: 300,
    upiPaid: 0,
    isUdhaar: true,
    transcript: 'initial',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });

  const editPayload = parseWithLocalFallback({
    utterance: 'Tel 155 rupaye kar do',
    activeDraft: baseDraft,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(editPayload.intent, 'EDIT_BILL');
  assert.equal(editPayload.items[0]?.overridePrice, 155);

  const { draft: edited } = applyEditToDraftBill({
    activeDraft: baseDraft,
    extractedItems: editPayload.items,
    customerQuery: editPayload.customerQuery,
    cashPaid: editPayload.cashPaid,
    upiPaid: editPayload.upiPaid,
    isUdhaar: editPayload.isUdhaar,
    transcript: 'Tel 155 rupaye kar do',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(edited.total, 598);
  assert.equal(edited.newUdhaar, 298);
});

test('Unknown item gets Rate Missing ₹0 flag and recalculates once rate entered', () => {
  const draft = buildNewDraftBill({
    customerQuery: 'Rajesh Sharma',
    extractedItems: [{ rawName: 'Organic Ghee', matchedSlug: null, qty: 1, unit: 'jar', overridePrice: null }],
    cashPaid: 0,
    upiPaid: 0,
    isUdhaar: true,
    transcript: '1 organic ghee',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(draft.items[0].rateMissing, true);
  assert.equal(draft.items[0].unitPrice, 0);
  assert.match(buildSpokenBillSummary(draft), /Rate kitna lagana hai/i);

  const updated = recalculateDraftTotals({
    ...draft,
    items: [{ ...draft.items[0], unitPrice: 450 }],
  });
  assert.equal(updated.items[0].rateMissing, false);
  assert.equal(updated.total, 450);
});

test('0-Token Pre-Router handles CONFIRM_BILL, QUERY_GALLA, QUERY_RESTOCK, QUERY_UDHAAR, and NOISE', () => {
  const galla = runPreRouter({
    utterance: 'Aaj ka galla batao',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(galla?.intent, 'QUERY_GALLA');
  assert.equal(galla?.parserSource, 'pre-router');
  assert.equal(galla?.targetTab, 'galla');

  const restock = runPreRouter({
    utterance: 'Aaj kya mangwana hai?',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(restock?.intent, 'QUERY_RESTOCK');
  assert.match(restock?.spokenReply ?? '', /Fortune Refined Oil/);
  assert.match(restock?.spokenReply ?? '', /Maggi Noodles/);

  const udhaar = runPreRouter({
    utterance: 'Rajesh Sharma ka kitna baaki hai?',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(udhaar?.intent, 'QUERY_UDHAAR');
  assert.equal(udhaar?.filterCustomerId, 'u_rajesh');
  assert.match(udhaar?.spokenReply ?? '', /420/);

  const noise = runPreRouter({
    utterance: '...',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(noise?.intent, 'NOISE');
  assert.match(noise?.bannerMessage ?? '', /Awaaz clear nahi aayi/);
});

test('Multi-item Hinglish utterance parses into all 3 items with exact ₹608 total', () => {
  const utterance =
    'Rajesh Sharma ke khate mein 5 kilo Aashirvaad atta, 2 litre Fortune tel, aur 1 Tata namak likho, 300 cash diye baaki udhaar';
  const parsed = parseWithLocalFallback({
    utterance,
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(parsed.intent, 'LOG_SALE');
  assert.equal(parsed.items.length, 3);
  assert.equal(parsed.cashPaid, 300);
  assert.equal(parsed.upiPaid, null);
  assert.equal(parsed.isUdhaar, true);

  const draft = buildNewDraftBill({
    customerQuery: parsed.customerQuery,
    extractedItems: parsed.items,
    cashPaid: parsed.cashPaid,
    upiPaid: parsed.upiPaid,
    isUdhaar: parsed.isUdhaar,
    transcript: utterance,
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(draft.customerName, 'Rajesh Sharma');
  assert.equal(draft.items.length, 3);
  assert.equal(draft.total, 608);
  assert.equal(draft.gstIncluded, 15.24);
  assert.equal(draft.cashPaid, 300);
  assert.equal(draft.upiPaid, 0);
  assert.equal(draft.newUdhaar, 308);
  assert.equal(draft.changeToReturn, 0);
});

test('Devanagari (hi-IN) mic transcript resolves Rajesh Sharma, items, and ₹300 cash accurately', () => {
  const hindiUtterance = 'राजेश शर्मा को 5 किलो आटा 3 लीटर तेल 300 कैश';
  const roman = transliterateDevanagariToLatin(hindiUtterance);
  assert.match(roman, /rajesh/i);
  assert.match(roman, /sharma/i);
  assert.match(roman, /cash/i);

  // Direct customer match from Devanagari name
  const custRes = matchCustomer('राजेश शर्मा', MOCK_CUSTOMERS);
  assert.equal(custRes.matched?.id, 'u_rajesh');
  assert.equal(custRes.ambiguous.length, 0);

  // Full fallback parse & draft calculation on exact reported mic transcript
  const parsed = parseWithLocalFallback({
    utterance: hindiUtterance,
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(parsed.intent, 'LOG_SALE');
  assert.equal(parsed.cashPaid, 300);

  const draft = buildNewDraftBill({
    customerQuery: parsed.customerQuery,
    extractedItems: parsed.items,
    cashPaid: parsed.cashPaid,
    upiPaid: parsed.upiPaid,
    isUdhaar: parsed.isUdhaar,
    transcript: hindiUtterance,
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(draft.customerId, 'u_rajesh');
  assert.equal(draft.customerName, 'Rajesh Sharma');
  assert.equal(draft.items.length, 2);
  assert.equal(draft.total, 740);
  assert.equal(draft.cashPaid, 300);
  assert.equal(draft.newUdhaar, 440);
});

test('Devanagari ambiguous Sharma ji and 0-token commands resolve accurately', () => {
  const ambig = matchCustomer('शर्मा जी', MOCK_CUSTOMERS);
  assert.equal(ambig.matched, null);
  assert.equal(ambig.ambiguous.length, 2);

  const gallaHi = runPreRouter({
    utterance: 'आज का गल्ला बताओ',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(gallaHi?.intent, 'QUERY_GALLA');
  assert.equal(gallaHi?.targetTab, 'galla');

  const udhaarHi = runPreRouter({
    utterance: 'राजेश शर्मा का कितना बाकी है?',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(udhaarHi?.intent, 'QUERY_UDHAAR');
  assert.equal(udhaarHi?.filterCustomerId, 'u_rajesh');

  const activeDraft = buildNewDraftBill({
    customerQuery: 'राजेश शर्मा',
    extractedItems: [{ rawName: 'आटा', matchedSlug: null, qty: 2, unit: 'kg', overridePrice: null }],
    cashPaid: 100,
    upiPaid: 0,
    isUdhaar: true,
    transcript: 'राजेश शर्मा को 2 किलो आटा',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  const confirmHi = runPreRouter({
    utterance: 'हां, भेज दो',
    activeDraft,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(confirmHi?.intent, 'CONFIRM_BILL');
  assert.equal(confirmHi?.shouldConfirmActiveDraft, true);
});

test('Explicit parserMode="offline" bypasses Gemini LLM and parses locally', async () => {
  const res = await parseVoiceWithGeminiOrFallback({
    utterance: 'Rajesh Sharma ko 5 kilo atta, 2 litre tel, 300 cash diye baaki udhaar',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    parserMode: 'offline',
  });
  assert.equal(res.source, 'fallback');
  assert.equal(res.modelUsed, undefined);
  assert.equal(res.payload.intent, 'LOG_SALE');
  assert.equal(res.payload.items.length, 2);
  assert.equal(res.payload.cashPaid, 300);
});

test('Hindi and Hinglish talkback speech formatters produce clean Devanagari and Hinglish text', () => {
  const billReply = 'Rajesh Sharma: 3 items, total 608 rupaye. 300 cash, 308 udhaar. Confirm karein?';
  const hi = toDevanagariHindiSpeech(billReply);
  assert.match(hi, /राजेश शर्मा/);
  assert.match(hi, /608 रुपये/);
  assert.match(hi, /300 कैश/);
  assert.match(hi, /308 उधार/);
  assert.match(hi, /कन्फर्म करें\?/);

  const gallaReply = 'Aaj ka galla: 3 bills, total bikri 553 rupaye. Cash 212, UPI 232, aur udhaar 109 rupaye.';
  const hiGalla = toDevanagariHindiSpeech(gallaReply);
  assert.match(hiGalla, /आज का गल्ला/);
  assert.match(hiGalla, /यूपीआई 232/);

  const hinglish = toHinglishSpeech('Rajesh Sharma — total ₹608');
  assert.equal(hinglish, 'Rajesh Sharma, total 608 rupees');
});

test('Natural Hinglish confirm phrases including "ha bhej do" confirm active drafts without false positives', () => {
  const activeDraft = buildNewDraftBill({
    customerQuery: 'Rajesh Sharma',
    extractedItems: [{ rawName: 'Aashirvaad atta', matchedSlug: 'atta', qty: 5, unit: 'kg', overridePrice: null }],
    cashPaid: 100,
    upiPaid: 0,
    isUdhaar: true,
    transcript: 'Rajesh Sharma 5 kilo atta 100 cash',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });

  for (const phrase of [
    'ha bhej do',
    'Ha, bhej do.',
    'haa bhej do',
    'ha bhejdo',
    'ha bill bhej do',
    'ji ha bhej dijiye',
    'ok bhej do',
    'sahi hai bhej do',
    'ha save kar do',
    'whatsapp par bhej do',
  ]) {
    const res = runPreRouter({
      utterance: phrase,
      activeDraft,
      items: MOCK_ITEMS,
      customers: MOCK_CUSTOMERS,
      todayStats: MOCK_TODAY,
    });
    assert.equal(res?.intent, 'CONFIRM_BILL', `Expected CONFIRM_BILL for "${phrase}"`);
    assert.equal(res?.shouldConfirmActiveDraft, true, `Expected shouldConfirmActiveDraft for "${phrase}"`);
  }

  // Must NOT falsely confirm an edit utterance
  const editRes = runPreRouter({
    utterance: 'Ha tel 155 rupaye kar do',
    activeDraft,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(editRes, null);
});

test('Offline Trie + Levenshtein intent matcher catches exact phrases, ASR typos, and blocks negations/sales', () => {
  // Exact Trie hits
  const exactConfirm = matchOfflineBillingIntent('ha bhej do');
  assert.equal(exactConfirm?.intent, 'CONFIRM_BILL');
  assert.equal(exactConfirm?.strategy, 'trie-exact');
  assert.equal(exactConfirm?.score, 1);

  // Levenshtein fuzzy typo hits (Wispr Flow / ASR phonetic slips)
  const typoConfirm = matchOfflineBillingIntent('ha behj do');
  assert.equal(typoConfirm?.intent, 'CONFIRM_BILL');
  assert.equal(typoConfirm?.strategy, 'levenshtein');
  assert.ok((typoConfirm?.score ?? 0) >= 0.78);

  const typoConfirm2 = matchOfflineBillingIntent('confrm kar do');
  assert.equal(typoConfirm2?.intent, 'CONFIRM_BILL');
  assert.equal(typoConfirm2?.strategy, 'levenshtein');

  const typoGalla = matchOfflineBillingIntent('aaj ka gala batao');
  assert.equal(typoGalla?.intent, 'QUERY_GALLA');
  assert.equal(typoGalla?.strategy, 'levenshtein');

  const typoRestock = matchOfflineBillingIntent('kya mangana hai');
  assert.equal(typoRestock?.intent, 'QUERY_RESTOCK');
  assert.equal(typoRestock?.strategy, 'levenshtein');

  const typoUdhaar = runPreRouter({
    utterance: 'Rajesh Sharma ka kitna bakki hai',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(typoUdhaar?.intent, 'QUERY_UDHAAR');
  assert.equal(typoUdhaar?.filterCustomerId, 'u_rajesh');

  // Cancel phrases resolve cleanly to CANCEL_BILL (both exact Trie and Levenshtein typo)
  assert.equal(matchOfflineBillingIntent('cancel kar do')?.intent, 'CANCEL_BILL');
  assert.equal(matchOfflineBillingIntent('cancle kar do')?.intent, 'CANCEL_BILL');
  assert.equal(matchOfflineBillingIntent('bill cancel kar do')?.intent, 'CANCEL_BILL');
  assert.equal(matchOfflineBillingIntent('cancel karo')?.intent, 'CANCEL_BILL');
  assert.equal(matchOfflineBillingIntent('nahi bhej do')?.intent, 'CANCEL_BILL');
  assert.equal(matchOfflineBillingIntent('mat bhejo')?.intent, 'CANCEL_BILL');
  assert.equal(matchOfflineBillingIntent('rehne do')?.intent, 'CANCEL_BILL');

  const cancelDraft = buildNewDraftBill({
    customerQuery: 'Rajesh Sharma',
    extractedItems: [{ rawName: 'atta', matchedSlug: 'atta', qty: 5, unit: 'kg', overridePrice: null }],
    cashPaid: 100,
    upiPaid: 0,
    isUdhaar: true,
    transcript: 'test',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  const cancelledRes = runPreRouter({
    utterance: 'cancel kar do',
    activeDraft: cancelDraft,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(cancelledRes?.intent, 'CANCEL_BILL');
  assert.equal(cancelledRes?.draft, null);

  // Strict safety guards: short negations, item-specific statements & sales must NOT falsely trigger commands
  assert.equal(matchOfflineBillingIntent('na'), null);
  assert.equal(matchOfflineBillingIntent('no'), null);
  assert.equal(matchOfflineBillingIntent('atta hata do'), null);
  assert.equal(
    matchOfflineBillingIntent(
      'Rajesh Sharma ke khate mein 5 kilo Aashirvaad atta, 2 litre Fortune tel, 300 cash diye baaki udhaar'
    ),
    null
  );
});

test('Low-stock threshold detection, projected draft stock, and smart default restock quantities', () => {
  // Smart default: max(2 * threshold - stock, threshold)
  assert.equal(computeSuggestedRestockQty(7, 10), 13);
  assert.equal(computeSuggestedRestockQty(4, 8), 12);
  assert.equal(computeSuggestedRestockQty(12, 10), 10);
  assert.equal(computeSuggestedRestockQty(0, 12), 24);

  // Projected stock during Draft Bill
  const attaProj = getProjectedStockAfterDraft(MOCK_ITEMS[0], 5); // stock 12, threshold 10 -> 7 kg
  assert.equal(attaProj.projectedStock, 7);
  assert.equal(attaProj.isLowStock, true);
  assert.equal(attaProj.dropsBelowThreshold, true);

  const saltProj = getProjectedStockAfterDraft(MOCK_ITEMS[2], 2); // stock 25, threshold 10 -> 23 pkt
  assert.equal(saltProj.projectedStock, 23);
  assert.equal(saltProj.isLowStock, false);

  // Post-sale alerts aggregated across sold lines
  const alerts = computeLowStockAlertsAfterSale(
    [
      { itemId: 'u_atta', qty: 5 },
      { itemId: 'u_tel', qty: 2 },
      { itemId: 'u_namak', qty: 1 },
    ],
    MOCK_ITEMS
  );
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].itemId, 'u_atta');
  assert.equal(alerts[0].remainingStock, 7);
  assert.equal(alerts[0].suggestedOrderQty, 13);
  assert.equal(alerts[1].itemId, 'u_tel');
  assert.equal(alerts[1].remainingStock, 4);
  assert.equal(alerts[1].suggestedOrderQty, 12);

  const speech = buildPostConfirmLowStockSpeech(alerts);
  assert.match(speech, /Aashirvaad Atta 7 kg/);
  assert.match(speech, /Fortune Refined Oil 4 L/);
  assert.match(speech, /Kya mangwa loon\?/);
});

test('Voice ORDER_RESTOCK works for quick replies, itemized orders, active draft edits, and cancel in Offline mode', () => {
  const alerts = computeLowStockAlertsAfterSale(
    [
      { itemId: 'u_atta', qty: 5 },
      { itemId: 'u_tel', qty: 2 },
    ],
    MOCK_ITEMS
  );

  // 1. Trie + Levenshtein quick restock commands (0-token)
  assert.equal(matchOfflineBillingIntent('haan mangwa lo')?.intent, 'ORDER_RESTOCK');
  assert.equal(matchOfflineBillingIntent('ha mangwalo')?.intent, 'ORDER_RESTOCK');
  assert.equal(matchOfflineBillingIntent('order kar do')?.intent, 'ORDER_RESTOCK');
  assert.equal(matchOfflineBillingIntent('sab mangwa lo')?.intent, 'ORDER_RESTOCK');
  assert.equal(matchOfflineBillingIntent('restok kar do')?.intent, 'ORDER_RESTOCK');

  // Must NOT match quick Trie when specific items or quantities are mentioned
  assert.equal(matchOfflineBillingIntent('atta aur tel mangwa lo'), null);
  assert.equal(matchOfflineBillingIntent('20 kilo atta aur 10 litre tel mangwa lo'), null);

  // 2. Pre-router populates RestockDraft from post-confirm low-stock alerts on "haan mangwa lo"
  const quickRes = runPreRouter({
    utterance: 'haan mangwa lo',
    activeDraft: null,
    lowStockAlertItems: alerts,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(quickRes?.intent, 'ORDER_RESTOCK');
  assert.equal(quickRes?.restockDraft?.items.length, 2);
  assert.equal(quickRes?.restockDraft?.items[0].orderQty, 13);
  assert.equal(quickRes?.restockDraft?.items[1].orderQty, 12);

  // Contextual short affirmative "haan" when lowStockAlerts is visible and no DraftBill is open
  const shortYes = runPreRouter({
    utterance: 'haan',
    activeDraft: null,
    lowStockAlertItems: alerts,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(shortYes?.intent, 'ORDER_RESTOCK');
  assert.equal(shortYes?.restockDraft?.items.length, 2);

  // 3. Itemized restock without quantities -> smart default quantities
  const noQtyParsed = parseWithLocalFallback({
    utterance: 'atta aur tel mangwa lo',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(noQtyParsed.intent, 'ORDER_RESTOCK');
  assert.equal(noQtyParsed.items.length, 2);
  assert.equal(noQtyParsed.items[0].qty, 0);
  const noQtyApplied = applyRestockCommandToDraft({
    activeRestockDraft: null,
    lowStockAlertItems: alerts,
    extractedItems: noQtyParsed.items,
    useAlertDefaults: false,
    transcript: 'atta aur tel mangwa lo',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    resolveItem: matchCatalogItem,
  });
  assert.equal(noQtyApplied.draft?.items[0].orderQty, 13);
  assert.equal(noQtyApplied.draft?.items[1].orderQty, 12);

  // 4. Itemized restock WITH explicit spoken quantities
  const explicitParsed = parseWithLocalFallback({
    utterance: '20 kilo atta aur 10 litre tel mangwa lo',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(explicitParsed.intent, 'ORDER_RESTOCK');
  assert.equal(explicitParsed.items.length, 2);
  const explicitApplied = applyRestockCommandToDraft({
    activeRestockDraft: null,
    lowStockAlertItems: alerts,
    extractedItems: explicitParsed.items,
    useAlertDefaults: false,
    transcript: '20 kilo atta aur 10 litre tel mangwa lo',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    resolveItem: matchCatalogItem,
  });
  assert.equal(explicitApplied.draft?.items[0].orderQty, 20);
  assert.equal(explicitApplied.draft?.items[1].orderQty, 10);

  // 5. Active RestockDraft voice edit ("atta 25 kilo kar do") and removal ("tel hata do")
  const editParsed = parseWithLocalFallback({
    utterance: 'atta 25 kilo kar do',
    activeDraft: null,
    activeRestockDraft: explicitApplied.draft,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(editParsed.intent, 'ORDER_RESTOCK');
  const editedDraft = applyRestockCommandToDraft({
    activeRestockDraft: explicitApplied.draft,
    lowStockAlertItems: alerts,
    extractedItems: editParsed.items,
    useAlertDefaults: false,
    transcript: 'atta 25 kilo kar do',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    resolveItem: matchCatalogItem,
  });
  assert.equal(editedDraft.draft?.items.find((i) => i.slug === 'atta')?.orderQty, 25);

  const removeParsed = parseWithLocalFallback({
    utterance: 'tel hata do',
    activeDraft: null,
    activeRestockDraft: editedDraft.draft,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(removeParsed.intent, 'ORDER_RESTOCK');
  assert.equal(removeParsed.items[0]?.restockAction, 'remove');
  const afterRemove = applyRestockCommandToDraft({
    activeRestockDraft: editedDraft.draft,
    lowStockAlertItems: alerts,
    extractedItems: removeParsed.items,
    useAlertDefaults: false,
    transcript: 'tel hata do',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    resolveItem: matchCatalogItem,
  });
  assert.equal(afterRemove.draft?.items.length, 1);
  assert.equal(afterRemove.draft?.items[0].slug, 'atta');

  // 6. Supplier grouping works cleanly
  const groups = groupRestockLinesBySupplier(explicitApplied.draft!.items, MOCK_SUPPLIERS);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].supplier?.name, 'Agarwal Wholesale Distributors');

  // 7. Saying "cancel kar do" with RestockDraft open cancels the RestockDraft cleanly
  const cancelRestock = runPreRouter({
    utterance: 'cancel kar do',
    activeDraft: null,
    activeRestockDraft: afterRemove.draft,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
    todayStats: MOCK_TODAY,
  });
  assert.equal(cancelRestock?.intent, 'CANCEL_BILL');
  assert.equal(cancelRestock?.shouldCancelRestockDraft, true);
  assert.equal(cancelRestock?.restockDraft, null);
});

test('Production shopUtils and WhatsApp message builders use real shopName with zero hardcoded demo UPI', async () => {
  const { getTodayDateKey, makeDocId } = await import('../../shared/shopUtils.ts');
  const {
    buildWhatsappReceiptUrl,
    buildWhatsappKhataReminderUrl,
    buildWhatsappRestockOrderUrl,
    buildWhatsappRestockDraftUrl,
  } = await import('../../src/utils/voiceAndWhatsapp.ts');

  assert.match(getTodayDateKey(new Date('2026-04-08T10:00:00Z')), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(makeDocId('shop_abc', 'walk-in'), 'shop_abc_walk-in');

  const sampleTx = {
    id: 'tx_1',
    shopId: 'shop_abc',
    ownerId: 'shop_abc',
    createdByUid: 'uid_owner',
    createdByName: 'Owner',
    customerId: 'shop_abc_rajesh',
    customerName: 'Rajesh Sharma',
    customerPhone: '9876543210',
    transcript: 'Rajesh Sharma 5 kilo atta 300 cash',
    items: [
      {
        itemId: 'shop_abc_atta',
        slug: 'atta',
        name: 'Aashirvaad Atta',
        qty: 5,
        unit: 'kg',
        unitPrice: 52,
        gstPercent: 5,
        lineTotal: 260,
        gstIncluded: 12.38,
      },
    ],
    total: 260,
    gstIncluded: 12.38,
    cashPaid: 200,
    upiPaid: 0,
    newUdhaar: 60,
    changeToReturn: 0,
    parserSource: 'fallback' as const,
    status: 'confirmed' as const,
    dateKey: '2026-04-08',
    createdAtMs: 1_700_000_000_000,
  };

  const receiptUrl = decodeURIComponent(buildWhatsappReceiptUrl(sampleTx, 'Gupta Kirana Store'));
  assert.match(receiptUrl, /Gupta Kirana Store — Bill Receipt/);
  assert.doesNotMatch(receiptUrl, /bolbahi\.kirana@upi/i);

  const reminderUrl = decodeURIComponent(
    buildWhatsappKhataReminderUrl(MOCK_CUSTOMERS[0], 'Gupta Kirana Store')
  );
  assert.match(reminderUrl, /Gupta Kirana Store/);
  assert.doesNotMatch(reminderUrl, /bolbahi\.kirana@upi/i);

  const restockUrl = decodeURIComponent(
    buildWhatsappRestockOrderUrl(MOCK_SUPPLIERS[0], [MOCK_ITEMS[1]], 'Gupta Kirana Store')
  );
  assert.match(restockUrl, /Gupta Kirana Store/);

  const draftUrl = decodeURIComponent(
    buildWhatsappRestockDraftUrl(
      MOCK_SUPPLIERS[0],
      [
        {
          itemId: MOCK_ITEMS[1].id,
          slug: MOCK_ITEMS[1].slug,
          name: MOCK_ITEMS[1].name,
          unit: MOCK_ITEMS[1].unit,
          currentStock: 4,
          reorderThreshold: 5,
          orderQty: 12,
          supplierId: MOCK_SUPPLIERS[0].id,
        },
      ],
      'Gupta Kirana Store'
    )
  );
  assert.match(draftUrl, /Gupta Kirana Store/);
});

test('Wispr Flow multi-line bulleted and numbered lists parse cleanly into items, customer, and payments', () => {
  const fullCatalog: ItemDoc[] = [
    ...MOCK_ITEMS,
    {
      id: 'u_aloo',
      ownerId: 'u',
      slug: 'aloo',
      name: 'Potato / Aloo',
      aliases: ['aloo', 'alu', 'batata', 'potato'],
      unit: 'kg',
      price: 32,
      gstPercent: 0,
      stock: 22,
      reorderThreshold: 8,
      supplierId: 'u_agarwal',
    },
    {
      id: 'u_parle',
      ownerId: 'u',
      slug: 'parle',
      name: 'Parle-G Biscuit',
      aliases: ['parle', 'parle g', 'parle-g', 'biscuit'],
      unit: 'pkt',
      price: 10,
      gstPercent: 18,
      stock: 30,
      reorderThreshold: 10,
      supplierId: 'u_metro',
    },
  ];

  // Exact reported Wispr Flow bulleted dictation
  const wisprInput = `Rajesh Sharma ko:\n- 5 kg aata\n- 3 liter tel\n- 2 kg aloo\n- 300 cash`;
  const parsed = parseWithLocalFallback({
    utterance: wisprInput,
    activeDraft: null,
    items: fullCatalog,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(parsed.intent, 'LOG_SALE');
  assert.equal(parsed.customerQuery, 'Rajesh Sharma');
  assert.equal(parsed.cashPaid, 300);
  assert.equal(parsed.items.length, 3);
  assert.deepEqual(
    parsed.items.map((i) => [i.matchedSlug, i.qty]),
    [
      ['atta', 5],
      ['tel', 3],
      ['aloo', 2],
    ]
  );

  const draft = buildNewDraftBill({
    customerQuery: parsed.customerQuery,
    extractedItems: parsed.items,
    cashPaid: parsed.cashPaid,
    upiPaid: parsed.upiPaid,
    isUdhaar: parsed.isUdhaar,
    transcript: wisprInput,
    parserSource: 'fallback',
    catalog: fullCatalog,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(draft.customerId, 'u_rajesh');
  assert.equal(draft.total, 804); // 5*52 (260) + 3*160 (480) + 2*32 (64)
  assert.equal(draft.cashPaid, 300);
  assert.equal(draft.newUdhaar, 504);

  // Colon header without "ko", numbered list, decimal qty, attached unit, and hyphenated Parle-G
  const numberedInput = `Rajesh Sharma:\n1. 1.5kg chawal\n2. 2 Parle-G\n3. 100 upi`;
  const parsed2 = parseWithLocalFallback({
    utterance: numberedInput,
    activeDraft: null,
    items: fullCatalog,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(parsed2.intent, 'LOG_SALE');
  assert.equal(parsed2.customerQuery, 'Rajesh Sharma');
  assert.equal(parsed2.upiPaid, 100);
  assert.equal(parsed2.items.length, 2);
  assert.deepEqual(
    parsed2.items.map((i) => [i.matchedSlug, i.qty]),
    [
      ['chawal', 1.5],
      ['parle', 2],
    ]
  );
});

test('Username/password helpers and Shop Invite Code validation match Firestore security constraints', async () => {
  const {
    normalizeUsername,
    validateUsername,
    validatePassword,
    usernameToAuthEmail,
    deriveUsernameFromEmail,
    normalizeInviteCode,
    validateInviteCode,
    generateShopInviteCode,
    generateShopId,
    mapFirebaseAuthError,
  } = await import('../../src/utils/authHelpers.ts');

  assert.equal(normalizeUsername('  @Rajesh_Shop  '), 'rajesh_shop');
  assert.equal(validateUsername('rajesh_shop'), null);
  assert.ok(validateUsername('ab'));
  assert.ok(validateUsername('bad user!'));
  assert.equal(usernameToAuthEmail('  @Amit.Counter2 '), 'amit.counter2@bolbahi.shop');

  assert.equal(validatePassword('123456'), null);
  assert.ok(validatePassword('12345'));

  assert.equal(deriveUsernameFromEmail('sharma.store@gmail.com', 'uid123'), 'sharma.store');
  assert.match(deriveUsernameFromEmail(null, 'AbC123456'), /^user_abc123456$/);

  const code = generateShopInviteCode();
  assert.match(code, /^BOL-[A-Z0-9]{6}$/);
  assert.equal(validateInviteCode(code), null);
  assert.equal(normalizeInviteCode('  bol-7x4p92  '), 'BOL-7X4P92');
  assert.ok(validateInviteCode('123'));

  const shopId = generateShopId('Sharma Kirana Store', 1_700_000_000_000);
  assert.match(shopId, /^[a-zA-Z0-9_-]{1,48}$/);

  const notAllowed = mapFirebaseAuthError({ code: 'auth/operation-not-allowed' });
  assert.equal(notAllowed.needsEmailPasswordProvider, true);
  assert.match(notAllowed.message, /Email\/Password/i);

  const badCred = mapFirebaseAuthError({ code: 'auth/invalid-credential' });
  assert.equal(badCred.needsEmailPasswordProvider, undefined);
  assert.match(badCred.message, /Incorrect username or password/i);
});

test('suggestCustomerVoiceAliases pre-fills Hinglish honorific aliases cleanly for full, female, titled, and honorific names', async () => {
  const { suggestCustomerVoiceAliases } = await import('../../shared/shopUtils.ts');

  assert.deepEqual(suggestCustomerVoiceAliases(' '), { prefilled: [], extraSuggestions: [] });

  const amit = suggestCustomerVoiceAliases('Amit Gupta');
  assert.deepEqual(amit.prefilled, ['amit gupta', 'amit', 'gupta ji', 'amit ji', 'amit bhai']);
  assert.ok(amit.extraSuggestions.includes('gupta uncle'));
  assert.ok(amit.extraSuggestions.includes('gupta sahab'));

  const sunita = suggestCustomerVoiceAliases('Mrs. Sunita Verma');
  assert.deepEqual(sunita.prefilled, ['sunita verma', 'sunita', 'verma ji', 'sunita ji', 'sunita didi']);
  assert.ok(sunita.extraSuggestions.includes('verma aunty'));
  assert.ok(sunita.extraSuggestions.includes('sunita bhabhi'));

  // Avoid doubling trailing honorifics like "ji ji"
  const sharmaJi = suggestCustomerVoiceAliases('Sharma ji');
  assert.ok(sharmaJi.prefilled.includes('sharma ji'));
  assert.ok(sharmaJi.prefilled.includes('sharma'));
  assert.ok(!sharmaJi.prefilled.some((a) => a.includes('ji ji')));

  // Single-word name
  const raju = suggestCustomerVoiceAliases('Raju');
  assert.deepEqual(raju.prefilled, ['raju', 'raju ji', 'raju bhai']);
});

test('Walk-in no-udhaar bills skip phone & WhatsApp, while new-udhaar bills require confirming name and 10-digit phone', async () => {
  const {
    draftNeedsNewCustomerDetails,
    shouldOfferWhatsappReceipt,
    validateNewUdhaarCustomerInput,
  } = await import('../../shared/shopUtils.ts');

  // Case 1: Unknown customer, no name, no udhaar -> defaults to Walk-in Customer, cash auto-filled, NO prompt, NO WhatsApp
  const walkInParsed = parseWithLocalFallback({
    utterance: '2 kilo atta',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  const walkInDraft = buildNewDraftBill({
    customerQuery: walkInParsed.customerQuery,
    extractedItems: walkInParsed.items,
    cashPaid: walkInParsed.cashPaid,
    upiPaid: walkInParsed.upiPaid,
    isUdhaar: walkInParsed.isUdhaar,
    transcript: '2 kilo atta',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(walkInDraft.customerName, 'Walk-in Customer');
  assert.equal(walkInDraft.isWalkIn, true);
  assert.equal(walkInDraft.newUdhaar, 0);
  assert.equal(walkInDraft.cashPaid, 104);
  assert.equal(draftNeedsNewCustomerDetails(walkInDraft), false);
  assert.equal(shouldOfferWhatsappReceipt(walkInDraft), false);

  // Case 2: Unsaved customer spoken name + NO udhaar -> stays Walk-in Customer, NO prompt, NO WhatsApp
  const namedWalkInParsed = parseWithLocalFallback({
    utterance: 'Rohan Verma ko 2 kilo atta',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  const namedWalkInDraft = buildNewDraftBill({
    customerQuery: namedWalkInParsed.customerQuery,
    extractedItems: namedWalkInParsed.items,
    cashPaid: namedWalkInParsed.cashPaid,
    upiPaid: namedWalkInParsed.upiPaid,
    isUdhaar: namedWalkInParsed.isUdhaar,
    transcript: 'Rohan Verma ko 2 kilo atta',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(namedWalkInDraft.customerName, 'Walk-in Customer');
  assert.equal(namedWalkInDraft.isWalkIn, true);
  assert.equal(namedWalkInDraft.pendingNewCustomerName, 'Rohan Verma');
  assert.equal(namedWalkInDraft.newUdhaar, 0);
  assert.equal(draftNeedsNewCustomerDetails(namedWalkInDraft), false);
  assert.equal(shouldOfferWhatsappReceipt(namedWalkInDraft), false);

  // Case 3: Unsaved customer spoken name + UDHAAR -> prompts to confirm name (pre-filled) + 10-digit phone
  const newUdhaarParsed = parseWithLocalFallback({
    utterance: 'Rohan Verma ko 2 kilo atta, 50 cash baaki udhaar',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  const newUdhaarDraft = buildNewDraftBill({
    customerQuery: newUdhaarParsed.customerQuery,
    extractedItems: newUdhaarParsed.items,
    cashPaid: newUdhaarParsed.cashPaid,
    upiPaid: newUdhaarParsed.upiPaid,
    isUdhaar: newUdhaarParsed.isUdhaar,
    transcript: 'Rohan Verma ko 2 kilo atta, 50 cash baaki udhaar',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(newUdhaarDraft.isWalkIn, true);
  assert.equal(newUdhaarDraft.pendingNewCustomerName, 'Rohan Verma');
  assert.equal(newUdhaarDraft.newUdhaar, 54);
  assert.equal(draftNeedsNewCustomerDetails(newUdhaarDraft), true);
  assert.equal(shouldOfferWhatsappReceipt(newUdhaarDraft), true);
  assert.match(buildSpokenBillSummary(newUdhaarDraft), /Rohan Verma.*phone number/i);

  // Case 4: No name + UDHAAR -> prompts for BOTH name & phone, rejects blank/walk-in names
  const anonUdhaarParsed = parseWithLocalFallback({
    utterance: '2 kilo atta udhaar',
    activeDraft: null,
    items: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  const anonUdhaarDraft = buildNewDraftBill({
    customerQuery: anonUdhaarParsed.customerQuery,
    extractedItems: anonUdhaarParsed.items,
    cashPaid: anonUdhaarParsed.cashPaid,
    upiPaid: anonUdhaarParsed.upiPaid,
    isUdhaar: anonUdhaarParsed.isUdhaar,
    transcript: '2 kilo atta udhaar',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(anonUdhaarDraft.isWalkIn, true);
  assert.equal(anonUdhaarDraft.pendingNewCustomerName, '');
  assert.equal(anonUdhaarDraft.newUdhaar, 104);
  assert.equal(draftNeedsNewCustomerDetails(anonUdhaarDraft), true);
  assert.match(buildSpokenBillSummary(anonUdhaarDraft), /naam aur 10-digit phone number/i);

  assert.equal(validateNewUdhaarCustomerInput('', '9876543210').valid, false);
  assert.equal(validateNewUdhaarCustomerInput('Walk-in Customer', '9876543210').valid, false);
  assert.equal(validateNewUdhaarCustomerInput('Rohan Verma', '12345').valid, false);
  assert.deepEqual(validateNewUdhaarCustomerInput('  Rohan   Verma ', '+91 98765-43210'), {
    valid: true,
    cleanName: 'Rohan Verma',
    cleanPhone: '919876543210',
    error: null,
  });

  // Case 5: Existing saved customer -> NO new-customer prompt, WhatsApp receipt IS offered
  const savedDraft = buildNewDraftBill({
    customerQuery: 'Rajesh Sharma',
    extractedItems: [{ rawName: 'atta', matchedSlug: 'atta', qty: 2, unit: 'kg', overridePrice: null }],
    cashPaid: 104,
    upiPaid: 0,
    isUdhaar: false,
    transcript: 'Rajesh Sharma 2 kilo atta 104 cash',
    parserSource: 'fallback',
    catalog: MOCK_ITEMS,
    customers: MOCK_CUSTOMERS,
  });
  assert.equal(savedDraft.isWalkIn, false);
  assert.equal(draftNeedsNewCustomerDetails(savedDraft), false);
  assert.equal(shouldOfferWhatsappReceipt(savedDraft), true);
});

test('Personal transaction notes normalize within 200 chars and stay strictly private from WhatsApp receipts', async () => {
  const { MAX_TRANSACTION_NOTE_LENGTH, normalizeTransactionNote } = await import('../../shared/shopUtils.ts');
  const { buildWhatsappReceiptUrl } = await import('../../src/utils/voiceAndWhatsapp.ts');

  assert.equal(normalizeTransactionNote('   Sent via\n  son   Friday  '), 'Sent via son Friday');
  assert.equal(normalizeTransactionNote(''), '');
  assert.equal(normalizeTransactionNote(null), '');
  assert.equal(
    normalizeTransactionNote('a'.repeat(260)).length,
    MAX_TRANSACTION_NOTE_LENGTH
  );

  const txWithPrivateNote = {
    id: 'tx_private_note_1',
    ownerId: 'shop1',
    customerId: 'u_rajesh',
    customerName: 'Rajesh Sharma',
    customerPhone: '9876543210',
    transcript: 'Rajesh Sharma 1 kilo atta 52 cash',
    items: [
      {
        itemId: 'u_atta',
        slug: 'atta',
        name: 'Aashirvaad Atta',
        qty: 1,
        unit: 'kg',
        unitPrice: 52,
        gstPercent: 0,
        lineTotal: 52,
        gstIncluded: 0,
      },
    ],
    total: 52,
    gstIncluded: 0,
    cashPaid: 52,
    upiPaid: 0,
    newUdhaar: 0,
    changeToReturn: 0,
    parserSource: 'fallback' as const,
    dateKey: '2026-12-11',
    note: 'SECRET_SHOPKEEPER_REMINDER_DO_NOT_SHARE',
    status: 'confirmed' as const,
  };

  const waUrl = buildWhatsappReceiptUrl(txWithPrivateNote, 'Soumyadeep Kirana Store');
  assert.ok(!waUrl.includes('SECRET_SHOPKEEPER_REMINDER_DO_NOT_SHARE'));
});

