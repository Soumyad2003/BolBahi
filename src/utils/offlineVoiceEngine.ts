import type {
  DraftBill,
  VoiceParseRequest,
  VoiceParseResponse,
} from '../../shared/types';
import { applyRestockCommandToDraft } from '../../shared/restockMath';
import { runPreRouter } from '../../server/utils/preRouter';
import { parseWithLocalFallback } from '../../server/utils/localFallbackParser';
import {
  applyEditToDraftBill,
  buildNewDraftBill,
  buildSpokenBillSummary,
  recalculateDraftTotals,
} from '../../server/utils/billMath';
import { matchCatalogItem } from '../../server/utils/fuzzyMatch';

/**
 * Pure browser-side voice parser & deterministic kirana billing engine.
 * Allows shopkeepers to dictate/type bills, edit items, check galla/khata,
 * and draft restocks with zero internet connection (no /api/voice/parse round-trip).
 */
export function parseVoiceLocallyInBrowser(
  params: VoiceParseRequest,
  label: 'Offline Local' | 'Offline Fallback' = 'Offline Local'
): VoiceParseResponse {
  const utterance = params.utterance.slice(0, 600).trim();
  const activeDraft = params.activeDraft ?? null;
  const activeRestockDraft = params.activeRestockDraft ?? null;
  const lowStockAlertItems = Array.isArray(params.lowStockAlertItems)
    ? params.lowStockAlertItems.slice(0, 30)
    : [];
  const items = Array.isArray(params.items) ? params.items.slice(0, 100) : [];
  const customers = Array.isArray(params.customers) ? params.customers.slice(0, 100) : [];
  const todayStats = params.todayStats ?? {
    totalSales: 0,
    cashTotal: 0,
    upiTotal: 0,
    udhaarTotal: 0,
    billCount: 0,
  };

  // Step 1: 0-Token Deterministic Pre-Router (confirm, cancel, galla, khata, quick restock)
  const preRouted = runPreRouter({
    utterance,
    activeDraft,
    activeRestockDraft,
    lowStockAlertItems,
    items,
    customers,
    todayStats,
  });
  if (preRouted) {
    return preRouted;
  }

  // Step 2: Local Hinglish / Devanagari / Wispr Flow fallback parser
  const payload = parseWithLocalFallback({
    utterance,
    activeDraft,
    activeRestockDraft,
    items,
    customers,
  });

  if (payload.intent === 'ORDER_RESTOCK') {
    const restockResult = applyRestockCommandToDraft({
      activeRestockDraft,
      lowStockAlertItems,
      extractedItems: payload.items,
      useAlertDefaults: Boolean(payload.useAlertDefaults),
      transcript: utterance,
      parserSource: 'fallback',
      catalog: items,
      resolveItem: matchCatalogItem,
    });

    return {
      intent: 'ORDER_RESTOCK',
      parserSource: 'fallback',
      parserLabel: label,
      draft: activeDraft,
      restockDraft: restockResult.draft,
      targetTab: 'counter',
      filterCustomerId: null,
      spokenReply: restockResult.spokenReply,
      bannerMessage:
        restockResult.unmatchedNames.length > 0
          ? `Not found in catalog: ${restockResult.unmatchedNames.join(', ')}`
          : null,
      bannerType: restockResult.unmatchedNames.length > 0 ? 'warning' : 'success',
      shouldConfirmActiveDraft: false,
      editedFields: [],
    };
  }

  if (payload.intent === 'NOISE' || (payload.items.length === 0 && payload.intent !== 'EDIT_BILL')) {
    return {
      intent: 'NOISE',
      parserSource: 'fallback',
      parserLabel: label,
      draft: activeDraft,
      targetTab: 'counter',
      filterCustomerId: null,
      spokenReply: 'Awaaz clear nahi aayi — phir se boliye.',
      bannerMessage: 'Awaaz clear nahi aayi — phir se boliye',
      bannerType: 'warning',
      shouldConfirmActiveDraft: false,
      editedFields: [],
    };
  }

  // Step 3: Deterministic MRP-inclusive GST & Split Payment math in the browser
  if (payload.intent === 'EDIT_BILL' && activeDraft) {
    const { draft, editedFields } = applyEditToDraftBill({
      activeDraft,
      extractedItems: payload.items,
      customerQuery: payload.customerQuery,
      cashPaid: payload.cashPaid,
      upiPaid: payload.upiPaid,
      isUdhaar: payload.isUdhaar,
      transcript: utterance,
      parserSource: 'fallback',
      catalog: items,
      customers,
    });

    return {
      intent: 'EDIT_BILL',
      parserSource: 'fallback',
      parserLabel: label,
      draft,
      targetTab: 'counter',
      filterCustomerId: null,
      spokenReply: buildSpokenBillSummary(draft, true),
      bannerMessage: null,
      bannerType: 'info',
      shouldConfirmActiveDraft: false,
      editedFields,
    };
  }

  const newDraft = buildNewDraftBill({
    customerQuery: payload.customerQuery,
    extractedItems: payload.items,
    cashPaid: payload.cashPaid,
    upiPaid: payload.upiPaid,
    isUdhaar: payload.isUdhaar,
    transcript: utterance,
    parserSource: 'fallback',
    catalog: items,
    customers,
  });

  return {
    intent: 'LOG_SALE',
    parserSource: 'fallback',
    parserLabel: label,
    draft: newDraft,
    targetTab: 'counter',
    filterCustomerId: null,
    spokenReply: buildSpokenBillSummary(newDraft, false),
    bannerMessage:
      newDraft.ambiguousCustomers.length > 1
        ? `Do customers match "${newDraft.customerQuery || 'Sharma ji'}" — please select below.`
        : newDraft.items.some((it) => it.rateMissing)
          ? 'Rate missing for an item — enter rate below.'
          : null,
    bannerType:
      newDraft.ambiguousCustomers.length > 1 || newDraft.items.some((it) => it.rateMissing)
        ? 'warning'
        : null,
    shouldConfirmActiveDraft: false,
    editedFields: [],
  };
}

/**
 * Deterministic browser-side draft total & MRP-inclusive GST recalculation.
 * Mirrors POST /api/bill/calculate with zero network dependency.
 */
export function recalculateDraftLocallyInBrowser(draft: DraftBill): {
  draft: DraftBill;
  spokenReply: string;
} {
  const recalculated = recalculateDraftTotals(draft);
  return {
    draft: recalculated,
    spokenReply: buildSpokenBillSummary(recalculated, true),
  };
}
