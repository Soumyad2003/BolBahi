import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVoiceLocallyInBrowser,
  recalculateDraftLocallyInBrowser,
} from './offlineVoiceEngine';
import type { CustomerDoc, ItemDoc } from '../../shared/types';

const SAMPLE_ITEMS: ItemDoc[] = [
  {
    id: 'item-atta',
    ownerId: 'owner-1',
    slug: 'aashirvaad-atta',
    name: 'Aashirvaad Atta',
    aliases: ['atta', 'aata', 'flour', 'gehu'],
    unit: 'kg',
    price: 50,
    gstPercent: 0,
    stock: 40,
    reorderThreshold: 10,
    supplierId: 'sup-1',
  },
  {
    id: 'item-maggi',
    ownerId: 'owner-1',
    slug: 'maggi-masala',
    name: 'Maggi Masala',
    aliases: ['maggi', 'maggie', 'noodles'],
    unit: 'packet',
    price: 14,
    gstPercent: 18,
    stock: 50,
    reorderThreshold: 12,
    supplierId: 'sup-1',
  },
  {
    id: 'item-oil',
    ownerId: 'owner-1',
    slug: 'fortune-mustard-oil',
    name: 'Fortune Mustard Oil',
    aliases: ['oil', 'tel', 'sarso tel', 'mustard oil'],
    unit: 'L',
    price: 160,
    gstPercent: 5,
    stock: 20,
    reorderThreshold: 5,
    supplierId: 'sup-1',
  },
];

const SAMPLE_CUSTOMERS: CustomerDoc[] = [
  {
    id: 'cust-ramesh',
    ownerId: 'owner-1',
    slug: 'ramesh-sharma',
    name: 'Ramesh Sharma',
    phone: '+919876543210',
    aliases: ['ramesh', 'sharma ji', 'ramesh sharma'],
    udhaarBalance: 250,
    lastPaymentDaysAgo: 4,
  },
];

const DEFAULT_TODAY_STATS = {
  totalSales: 0,
  cashTotal: 0,
  upiTotal: 0,
  udhaarTotal: 0,
  billCount: 0,
};

describe('offlineVoiceEngine (Browser-Local Offline Billing)', () => {
  it('parses a cash walk-in sale locally with MRP-inclusive GST', () => {
    const res = parseVoiceLocallyInBrowser({
      utterance: '2 kilo atta aur 5 maggi, 170 cash',
      items: SAMPLE_ITEMS,
      customers: SAMPLE_CUSTOMERS,
      suppliers: [],
      todayStats: DEFAULT_TODAY_STATS,
      activeDraft: null,
    });

    assert.equal(res.intent, 'LOG_SALE');
    assert.equal(res.parserSource, 'fallback');
    assert.equal(res.parserLabel, 'Offline Local');
    assert.ok(res.draft);
    assert.equal(res.draft.customerId, null);
    assert.equal(res.draft.customerName, 'Walk-in Customer');
    assert.equal(res.draft.items.length, 2);
    // 2 * 50 = 100 (0% GST) + 5 * 14 = 70 (18% GST inclusive) = 170
    assert.equal(res.draft.total, 170);
    assert.equal(res.draft.cashPaid, 170);
    assert.equal(res.draft.newUdhaar, 0);
    assert.ok(res.draft.gstIncluded > 0);
  });

  it('parses an udhaar sale for a known customer offline', () => {
    const res = parseVoiceLocallyInBrowser(
      {
        utterance: 'Ramesh Sharma ko 1 litre tel udhaar',
        items: SAMPLE_ITEMS,
        customers: SAMPLE_CUSTOMERS,
        suppliers: [],
        todayStats: DEFAULT_TODAY_STATS,
        activeDraft: null,
      },
      'Offline Fallback'
    );

    assert.equal(res.intent, 'LOG_SALE');
    assert.equal(res.parserLabel, 'Offline Fallback');
    assert.ok(res.draft);
    assert.equal(res.draft.customerId, 'cust-ramesh');
    assert.equal(res.draft.customerName, 'Ramesh Sharma');
    assert.equal(res.draft.total, 160);
    assert.equal(res.draft.newUdhaar, 160);
    assert.equal(res.draft.cashPaid, 0);
  });

  it('handles 0-token pre-router commands offline (confirm & galla query)', () => {
    const first = parseVoiceLocallyInBrowser({
      utterance: '1 kilo atta 50 cash',
      items: SAMPLE_ITEMS,
      customers: SAMPLE_CUSTOMERS,
      suppliers: [],
      todayStats: DEFAULT_TODAY_STATS,
      activeDraft: null,
    });
    assert.ok(first.draft);

    const confirmRes = parseVoiceLocallyInBrowser({
      utterance: 'Haan bhej do',
      items: SAMPLE_ITEMS,
      customers: SAMPLE_CUSTOMERS,
      suppliers: [],
      todayStats: DEFAULT_TODAY_STATS,
      activeDraft: first.draft,
    });
    assert.equal(confirmRes.intent, 'CONFIRM_BILL');
    assert.equal(confirmRes.shouldConfirmActiveDraft, true);

    const gallaRes = parseVoiceLocallyInBrowser({
      utterance: 'Aaj ka galla batao',
      items: SAMPLE_ITEMS,
      customers: SAMPLE_CUSTOMERS,
      suppliers: [],
      activeDraft: null,
      todayStats: {
        totalSales: 1200,
        cashTotal: 800,
        upiTotal: 300,
        udhaarTotal: 100,
        billCount: 6,
      },
    });
    assert.equal(gallaRes.intent, 'QUERY_GALLA');
    assert.match(gallaRes.spokenReply, /1,200|1200/);
  });

  it('edits an active draft bill locally and recalculates totals deterministically', () => {
    const initial = parseVoiceLocallyInBrowser({
      utterance: 'Ramesh Sharma ko 2 kilo atta, 100 cash',
      items: SAMPLE_ITEMS,
      customers: SAMPLE_CUSTOMERS,
      suppliers: [],
      todayStats: DEFAULT_TODAY_STATS,
      activeDraft: null,
    });
    assert.ok(initial.draft);
    assert.equal(initial.draft.total, 100);
    assert.equal(initial.draft.customerId, 'cust-ramesh');

    const editedInput = {
      ...initial.draft,
      items: initial.draft.items.map((it) => ({ ...it, qty: 3 })),
      cashPaid: 100,
    };

    const { draft: recalced, spokenReply } = recalculateDraftLocallyInBrowser(editedInput);
    assert.equal(recalced.total, 150);
    assert.equal(recalced.cashPaid, 100);
    assert.equal(recalced.newUdhaar, 50);
    assert.match(spokenReply, /150/);
  });
});
