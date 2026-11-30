# BolBahi — Voice-First Kirana Billing, Khata & Restock Copilot

**BolBahi** is a voice-first Hinglish billing, credit ledger (*khata*), daily cashbox (*galla*), and smart supplier restock assistant designed for Indian *kirana* shopkeepers.

It runs immediately out of the box with **zero login, zero database setup, and zero mandatory API keys**. All shop inventory, customers, suppliers, and bills persist locally in your browser (`localStorage`), while an optional Gemini Flash-Lite + Gemini TTS integration can be enabled anytime via `.env`.

> Looking for an exhaustive feature-by-feature specification? See [`FEATURES.txt`](./FEATURES.txt).

---

## Table of Contents

- [Core Features](#core-features)
- [How It Works (3-Tier Parsing Architecture)](#how-it-works-3-tier-parsing-architecture)
- [Quick Start: Option 1 — Docker (Recommended)](#quick-start-option-1--docker-recommended)
- [Quick Start: Option 2 — Local Node.js](#quick-start-option-2--local-nodejs)
- [Optional Configuration (`.env`)](#optional-configuration-env)
- [Try It Out: Sample Commands & Walkthrough](#try-it-out-sample-commands--walkthrough)
- [Pre-Seeded Demo Data & Resetting](#pre-seeded-demo-data--resetting)
- [API Endpoints](#api-endpoints)
- [Project Structure](#project-structure)
- [Testing & Build Verification](#testing--build-verification)
- [Deploying Live](#deploying-live)
- [Troubleshooting](#troubleshooting)

---

## Core Features

### 1. Voice Scratchpad & Multi-Modal Hinglish Input
- **Wispr Flow & Keyboard Friendly**: Auto-focused multi-line textarea supporting single-line Hinglish sentences, Hindi Devanagari script, and structured multi-line/bulleted lists (`-`, `•`, `*`, numbered lists, colons). Press **Enter** to process (`Shift+Enter` for a newline).
- **Tap-to-Speak Microphone**: Built-in Web Speech API mic (`en-IN`) with live interim transcripts and auto-submit on pause.
- **2.5s Silence Auto-Submit**: Optional hands-free toggle that automatically processes dictated text after 2.5 seconds of inactivity.
- **5 Quick-Speak Demo Buttons**: One-tap sample commands directly on the Counter screen to test split billing, ambiguous customers, voice edits, *galla* queries, and restock checks.
- **Smart Normalization**: Handles Hinglish number words (`aadha`, `paav`, `dedh`, `dhai`, `darjan`, `dhai sau`), attached units (`5kg`, `2l`), Devanagari-to-Latin transliteration, and mid-sentence self-corrections (`"5 nahi 3 kilo atta"` -> `3 kg`).

### 2. Hard Money Safety & Indian Kirana Billing Math
- **Unconfirmed Draft First**: Every spoken sale opens in an **Unconfirmed Draft Bill** card—inventory and *khata* are never changed until you say `"Haan, bhej do"` or tap **Confirm & Send WhatsApp**.
- **MRP-Inclusive GST Back-Calculation**: GST is transparently extracted from MRP (`gstIncluded = total - total / (1 + gst% / 100)`) and **never** added on top of the bill total.
- **Split Payments & Change**: Handles any mix of Cash, UPI (`GPay`, `PhonePe`, `Paytm`), and Udhaar, automatically computing **New Udhaar** or **Baaki Wapas (Change)**.
- **Voice & Touch Editing**: Edit rates (`"Tel 155 rupaye kar do"`), quantities, payment splits, or customer directly by voice (with blue flash confirmation) or touch controls.
- **Customer Disambiguation**: When an alias matches multiple customers (e.g., `"Sharma ji"` -> Rajesh Sharma vs. Vikram Sharma), confirmation is blocked until you pick the right customer card.
- **Unknown Item Learning**: Unlisted items appear with an inline rate box and a **Save to Catalog** checkbox so new products can be priced and learned on the spot.
- **5-Second Undo**: Confirming a bill shows a live `Undo (5s)` button that atomically reverses stock deductions, customer *udhaar*, newly saved items, and the bill entry.

### 3. Smart Low-Stock Alerts & Voice Restock Ordering
- **Projected Low-Stock Preview**: Draft lines warn before confirmation if a sale will drop an item to or below its reorder threshold.
- **Post-Confirm Alert Banner**: After saving a bill, BolBahi highlights low-stock items and asks *"Kya mangwa loon?"* with smart suggested order quantities (`max(2 × threshold - stock, threshold)`).
- **Editable Supplier-Grouped Restock Draft**: Say `"Haan mangwa lo"` or `"20 kilo atta aur 10 litre tel mangwa lo"` to build an editable restock draft grouped by wholesale supplier. Edit quantities or remove items by voice (`"Atta 25 kilo kar do"`, `"Tel hata do"`), send pre-filled WhatsApp orders per supplier, and tap **Mark Received (+Stock)** to update inventory in one batch.

### 4. Khata (Credit Ledger) & Customer Directory
- **Khata Ledger**: Displays total receivable (*Kul Udhaar*), customers sorted by highest pending balance, 1-tap polite WhatsApp payment reminders with embedded UPI links, partial/full payment settlement, and expandable verbatim voice transcript histories.
- **Customer Directory**: Searchable table/card list of all saved customers with `+91` phone numbers, voice aliases, 1-tap **Copy**, direct **Call** links, and an **Add Customer** form.

### 5. Galla (Daily Summary) & Inventory Management
- **Aaj Ka Galla**: Live daily KPIs for Total Sales, Cash in Galla, UPI/Online, New Udhaar Today, and Bill Count.
- **Low-Stock Restock Queue**: Supplier-grouped queue of all items at or below reorder threshold with 1-click WhatsApp ordering.
- **Full Shop Inventory**: Filterable (`All` / `Low Stock`) catalog with MRP, GST %, live stock vs. threshold, and `+10` quick-restock buttons.

### 6. Dual-Engine Voice Read-Back & WhatsApp/UPI Links
- Speaks confirmations in clear Hinglish/Hindi via optional **Gemini TTS** (`/api/tts`) with automatic fallback to browser Indian voices (`en-IN` / `hi-IN` with Devanagari conversion), plus a **Mute/Voice On** header button and **Replay** control.
- Generates 1-click `wa.me` WhatsApp receipts, *khata* payment reminders (both with `upi://pay` links), and supplier restock order messages.

---

## How It Works (3-Tier Parsing Architecture)

```text
Voice / Wispr Flow / Text Input
             │
             ▼
  ┌──────────────────────────────────────────────────────┐
  │ Tier 1: 0-Token Local Pre-Router (Trie + Levenshtein)│
  │ Handles confirm, cancel, quick restock, galla,       │
  │ restock check, and khata queries in <1ms (0 tokens)  │
  └──────────────────────────┬───────────────────────────┘
                             │ (Complex sale / edit / itemized restock)
                             ▼
  ┌──────────────────────────────────────────────────────┐
  │ Tier 2: Gemini Flash-Lite (Optional, if key set)     │
  │ Strict JSON entity extraction only (4s timeout)      │
  │                         OR                           │
  │ Tier 3: Offline Local Hinglish Parser                │
  │ Automatic fallback / user-selectable Offline mode    │
  └──────────────────────────┬───────────────────────────┘
                             │
                             ▼
  ┌──────────────────────────────────────────────────────┐
  │ Deterministic Node.js Math (billMath / restockMath)  │
  │ MRP-inclusive GST, Cash/UPI/Udhaar/Change, Stock     │
  └──────────────────────────┬───────────────────────────┘
                             │
                             ▼
            Browser UI + localStorage Persistence
```

---

## Quick Start: Option 1 — Docker (Recommended)

Run BolBahi in a single command with **no Node.js installation, no `.env` file, and no API keys required**.

### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running.

### Run the App
Open a terminal in the project root folder (where `docker-compose.yml` and `app.dockerfile` live) and run:

```bash
docker compose up --build
```

Once you see `BolBahi server running on http://0.0.0.0:3000`, open:

**http://localhost:3000**

### Useful Docker Commands
```bash
# Run in the background (detached mode)
docker compose up -d --build

# View server logs
docker compose logs -f

# Stop and remove containers
docker compose down
```

> **Note:** The Dockerfile is named `app.dockerfile` and is automatically referenced by `docker-compose.yml`.

---

## Quick Start: Option 2 — Local Node.js

### Prerequisites
- **Node.js 22+** (or Node.js 20+) and **npm**.

### Development Mode (Hot Express + Vite Middleware)
```bash
# 1. Install dependencies
npm install --legacy-peer-deps

# 2. Start the full-stack dev server on port 3000
npm run dev
```

Open **http://localhost:3000** in your browser.

### Production Build & Start (Locally)
```bash
npm run build
NODE_ENV=production PORT=3000 ./node_modules/.bin/tsx server.ts
```

---

## Optional Configuration (`.env`)

BolBahi runs completely offline by default without any `.env` file. If you want to enable **Gemini Flash-Lite** AI voice parsing and **Gemini TTS** voice read-back:

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Add your Google AI Studio Gemini API key inside `.env`:
   ```env
   GEMINI_API_KEY="your_actual_gemini_api_key"
   APP_URL="http://localhost:3000"
   ```
3. Restart the app (`docker compose up --build` or `npm run dev`).

### Switching Between Gemini LLM and Offline Mode
- Use the **Gemini LLM | Offline** toggle at the top of the **Voice Scratchpad** card.
- If `GEMINI_API_KEY` is not configured, BolBahi automatically defaults to **Offline Local** mode. If you manually select **Gemini LLM** without a key, it shows a calm inline notice (`GEMINI_API_KEY not set`) and seamlessly continues working via the Offline Local parser and browser speech.

---

## Try It Out: Sample Commands & Walkthrough

Type, paste, or dictate any of these into the **Voice Scratchpad** (or click the **Quick-Speak** buttons):

### 1. Split Cash + Udhaar Sale (Single-Line Hinglish)
```text
Rajesh Sharma ke khate mein 5 kilo Aashirvaad atta, 2 litre Fortune tel, aur 1 Tata namak likho, 300 cash diye baaki udhaar
```

### 2. Multi-Line Bulleted Dictation (Wispr Flow Style)
```text
Rajesh Sharma ko:
- 5 kg aata
- 3 liter tel
- 2 kg aloo
- 300 cash
```

### 3. Live Voice Edit on an Active Draft
```text
Tel 155 rupaye kar do
```
or
```text
Atta 3 kilo kar do
```

### 4. Voice Confirmation or Cancellation
```text
Haan, bhej do
```
```text
Cancel kar do
```

### 5. Ambiguous Customer Disambiguation + UPI
```text
Sharma ji ko 2 kilo chawal aur 1 Tata namak, 100 UPI kiya
```
*(Triggers customer selection cards for Rajesh Sharma vs. Vikram Sharma.)*

### 6. Voice-Controlled Restock Ordering
```text
Aaj kya mangwana hai?
```
```text
20 kilo atta aur 10 litre tel mangwa lo
```
*(While Restock Draft is open:)*
```text
Atta 25 kilo kar do
```
```text
Tel hata do
```

### 7. Khata & Galla Queries (0-Token Local)
```text
Rajesh Sharma ka kitna baaki hai?
```
```text
Aaj ka galla batao
```

---

## Pre-Seeded Demo Data & Resetting

On first load, BolBahi seeds your browser `localStorage` (`bolbahi_local_demo_v1`) with realistic kirana data:
- **15 Kirana Items**: Aashirvaad Atta, Fortune Refined Oil *(low stock)*, Tata Salt, India Gate Basmati Rice, Toor Dal *(low stock)*, Amul Taaza Milk, Sugar / Cheeni, Tata Tea Gold, Maggi Noodles *(low stock)*, Parle-G Biscuit, Surf Excel Small, Colgate Toothpaste, Onion / Pyaaz, Potato / Aloo, and Eggs.
- **6 Customers**: Rajesh Sharma (`₹420` udhaar), Vikram Sharma (`₹150` udhaar), Sunita Verma (`₹185` udhaar), Raju Yadav (`₹650` udhaar), Meena Nair (`₹0`), and Walk-in Cash Customer.
- **2 Wholesale Suppliers**: Agarwal Wholesale Traders and Metro FMCG Distributors.
- **3 Confirmed Sample Bills** for today so *Galla*, *Recent Bills*, and *Khata* histories work immediately.

To restore the clean initial dataset at any time, tap **Reset Demo Data** twice in the top header.

---

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check; reports `{ ok, service, hasGeminiKey }`. |
| `POST` | `/api/voice/parse` | Runs the 3-tier parsing pipeline (Pre-Router -> Gemini / Offline Fallback -> Deterministic Bill or Restock Math). |
| `POST` | `/api/bill/calculate` | Recalculates line totals, MRP-inclusive GST, Udhaar, and Change after manual draft edits. |
| `POST` | `/api/tts` | Synthesizes Hinglish/Hindi WAV speech via Gemini TTS (returns `{ fallback: "browser" }` when no key or on quota/timeout). |

---

## Project Structure

```text
bolbahi/
├── app.dockerfile                  # Production Docker image (Node 22 Alpine, port 3000)
├── docker-compose.yml              # 1-command Docker Compose setup
├── .env.example                    # Optional GEMINI_API_KEY & APP_URL placeholders
├── FEATURES.txt                    # Exhaustive feature specification
├── server.ts                       # Express API server + Vite dev / dist static serving
├── shared/
│   ├── types.ts                    # Shared TypeScript interfaces
│   ├── seedCatalog.ts              # 15 items, 6 customers, 2 suppliers, 3 seed bills
│   ├── restockMath.ts              # Low-stock detection, suggested qty & supplier grouping
│   └── hindiSpeech.ts              # Hinglish-to-Devanagari speech normalization
├── server/
│   ├── services/
│   │   ├── geminiParser.ts         # Optional Gemini Flash-Lite structured JSON parser
│   │   └── geminiTts.ts            # Optional Gemini TTS + WAV wrapper + cache
│   └── utils/
│       ├── preRouter.ts            # 0-token deterministic command router
│       ├── intentMatcher.ts        # Word-level Trie + Levenshtein intent matcher
│       ├── localFallbackParser.ts  # Offline Hinglish sale/edit/restock parser
│       ├── fuzzyMatch.ts           # Devanagari transliteration, Hinglish numbers, fuzzy matching
│       ├── billMath.ts             # MRP-inclusive GST, split payment & change math
│       └── bolbahi.test.ts         # Automated Node.js test suite
└── src/
    ├── App.tsx                     # Root state, localStorage sync, undo timer, voice orchestration
    ├── utils/
    │   ├── localDemoStore.ts       # Pure localStorage state engine (billing, undo, khata, restock)
    │   └── voiceAndWhatsapp.ts     # TTS playback, Quick-Speak presets, WhatsApp & UPI URL builders
    └── components/
        ├── Header.tsx              # Sticky header, parser badge, mute & 2-tap reset
        ├── BottomNav.tsx           # Mobile bottom navigation bar
        ├── CounterTab.tsx          # Main counter workspace + recent bills feed
        ├── VoiceScratchpad.tsx     # Dictation box, mic, mode toggle, auto-submit, quick-speak
        ├── DraftBillCard.tsx       # Unconfirmed draft bill, disambiguation, inline rate, low-stock preview
        ├── LowStockAlertBanner.tsx # Post-confirm low-stock alert & 1-click restock draft trigger
        ├── RestockDraftCard.tsx    # Editable supplier-grouped restock draft & WhatsApp/receive actions
        ├── KhataTab.tsx            # Credit ledger, customer directory, add customer, settle payment
        ├── GallaStockTab.tsx       # Daily sales KPIs, supplier restock queue, shop inventory
        └── ErrorBoundary.tsx       # Crash recovery UI
```

---

## Testing & Build Verification

Run the production build, TypeScript type-check, and automated unit test suite:

```bash
# Build production frontend bundle
npm run build

# Run TypeScript type check
npm run lint

# Run unit tests (bill math, Trie/Levenshtein, Wispr Flow lists, restock, local store)
npx tsx --test server/utils/bolbahi.test.ts
```

---

## Deploying Live

Because BolBahi ships with `app.dockerfile` and binds to `0.0.0.0:${PORT:-3000}`, it can be deployed directly to any Docker-compatible host:

- **Render**: New Web Service -> Connect GitHub repo -> Runtime: **Docker** -> Dockerfile Path: `app.dockerfile` -> optional `GEMINI_API_KEY` env var.
- **Railway**: New Project -> Deploy from GitHub -> automatically builds `app.dockerfile` -> set optional `GEMINI_API_KEY`.
- **Google Cloud Run**:
  ```bash
  gcloud run deploy bolbahi \
    --source . \
    --region asia-south1 \
    --allow-unauthenticated
  ```
- **Fly.io**: `fly launch --dockerfile app.dockerfile`

---

## Troubleshooting

- **`npm install` peer dependency conflict (`ERESOLVE`)**: Run `npm install --legacy-peer-deps`. (`app.dockerfile` already uses `--legacy-peer-deps` automatically.)
- **Port 3000 already in use**: Stop the other process on port `3000`, or map a different host port in `docker-compose.yml` (e.g., `"3001:3000"`) or run `PORT=3001 npm run dev`.
- **Docker build fails on Windows**: Ensure Docker Desktop is open and running before executing `docker compose up --build`.
- **Microphone button says Web Speech API is unavailable**: Some browsers/iframes restrict Web Speech API. Dictate directly into the text box with Wispr Flow, type commands manually, or tap any of the 5 **Quick-Speak** buttons.
- **Data looks out of sync or you want a fresh start**: Click **Reset Demo Data** twice in the top bar (or clear `bolbahi_local_demo_v1` in browser DevTools -> Application -> Local Storage).
