# BolBahi — Voice-First Kirana Billing, Khata & Restock Copilot

**BolBahi** is a production voice-first Hinglish billing, credit ledger (*khata*), daily cashbox (*galla*), and supplier restock application built for Indian *kirana* shopkeepers and their counter teams.

All shop inventory, customers, wholesale suppliers, bills, and worker memberships sync in real time through **Firebase Authentication** and **Cloud Firestore** with shop-scoped role-based access control (RBAC). Optional **Gemini Flash-Lite** AI parsing and **Gemini TTS** read-back can be enabled via `.env`, while the built-in 0-token pre-router and offline Hinglish parser keep counter billing fast and resilient at all times.

> Looking for an exhaustive feature-by-feature specification? See [`FEATURES.txt`](./FEATURES.txt).

---

## Table of Contents

- [Core Features](#core-features)
- [Multi-Worker Shop Accounts & Onboarding](#multi-worker-shop-accounts--onboarding)
- [How It Works (3-Tier Parsing Architecture)](#how-it-works-3-tier-parsing-architecture)
- [Quick Start: Option 1 — Docker (Recommended)](#quick-start-option-1--docker-recommended)
- [Quick Start: Option 2 — Local Node.js](#quick-start-option-2--local-nodejs)
- [Optional Configuration (`.env`)](#optional-configuration-env)
- [Sample Voice Commands](#sample-voice-commands)
- [API Endpoints](#api-endpoints)
- [Project Structure](#project-structure)
- [Testing & Build Verification](#testing--build-verification)
- [Deploying Live](#deploying-live)
- [Troubleshooting](#troubleshooting)

---

## Core Features

### 1. Multi-Worker Shared Shop & Firebase Cloud Sync
- **Username + Password & Google Sign-In**: Shop owners and counter workers sign in with a username & password (`@username`) or Google account via Firebase Authentication.
- **Create Shop & Invite Workers**: Owners create a clean production shop (starting with only the built-in **Walk-in Cash Customer**), receive a unique `BOL-XXXXXX` Shop Invite Code, and share it with counter staff to join the live shared shop.
- **Role-Based Access Control (RBAC)**: Enforced both in the UI and in `firestore.rules`. Owners manage the team roster, rotate invite codes, remove workers, and manage wholesale suppliers; workers can bill customers, settle *khata*, add catalog items/customers, and update stock in real time.

### 2. Voice Scratchpad & Multi-Modal Hinglish Input
- **Wispr Flow & Keyboard Friendly**: Auto-focused multi-line textarea supporting single-line Hinglish sentences, Hindi Devanagari script, and structured multi-line/bulleted lists (`-`, `•`, `*`, numbered lists, colons). Press **Enter** to process (`Shift+Enter` for a newline).
- **Tap-to-Speak Microphone**: Built-in Web Speech API mic (`en-IN`) with live interim transcripts and auto-submit on pause.
- **2.5s Silence Auto-Submit**: Optional hands-free toggle that automatically processes dictated text after 2.5 seconds of inactivity.
- **Smart Normalization**: Handles Hinglish number words (`aadha`, `paav`, `dedh`, `dhai`, `darjan`, `dhai sau`), attached units (`5kg`, `2l`), Devanagari-to-Latin transliteration, and mid-sentence self-corrections (`"5 nahi 3 kilo atta"` -> `3 kg`).

### 3. Hard Money Safety & Indian Kirana Billing Math
- **Unconfirmed Draft First**: Every spoken sale opens in an **Unconfirmed Draft Bill** card—inventory and *khata* are never changed until you say `"Haan, bhej do"` or tap **Confirm & Send WhatsApp**.
- **MRP-Inclusive GST Back-Calculation**: GST is transparently extracted from MRP (`gstIncluded = total - total / (1 + gst% / 100)`) and **never** added on top of the bill total.
- **Split Payments & Change**: Handles any mix of Cash, UPI (`GPay`, `PhonePe`, `Paytm`), and Udhaar, automatically computing **New Udhaar** or **Baaki Wapas (Change)**.
- **Voice & Touch Editing**: Edit rates (`"Tel 155 rupaye kar do"`), quantities, payment splits, or customer directly by voice (with blue flash confirmation) or touch controls.
- **Customer Disambiguation**: When an alias matches multiple customers (e.g., `"Sharma ji"`), confirmation is blocked until you pick the exact customer card.
- **On-the-Fly Catalog Learning**: Unlisted items appear with an inline rate box and a **Save to Catalog** checkbox so new products can be priced and saved directly to Firestore inventory on confirmation.
- **5-Second Undo**: Confirming a bill shows a live `Undo (5s)` button that atomically reverses stock deductions, customer *udhaar*, newly saved items, and the Firestore transaction.

### 4. Smart Low-Stock Alerts & Voice Restock Ordering
- **Projected Low-Stock Preview**: Draft lines warn before confirmation if a sale will drop an item to or below its reorder threshold.
- **Post-Confirm Alert Banner**: After saving a bill, BolBahi highlights low-stock items and asks *"Kya mangwa loon?"* with smart suggested order quantities (`max(2 × threshold - stock, threshold)`).
- **Editable Supplier-Grouped Restock Draft**: Say `"Haan mangwa lo"` or `"20 kilo atta aur 10 litre tel mangwa lo"` to build an editable restock draft grouped by wholesale supplier. Edit quantities or remove items by voice (`"Atta 25 kilo kar do"`, `"Tel hata do"`), send pre-filled WhatsApp orders per supplier, and tap **Mark Received (+Stock)** to update Firestore inventory in one batch.

### 5. Khata (Credit Ledger) & Customer Directory
- **Khata Ledger**: Displays total receivable (*Kul Udhaar*), customers sorted by highest pending balance, 1-tap polite WhatsApp payment reminders branded with your real shop name, partial/full payment settlement, and expandable verbatim voice transcript histories.
- **Customer Directory & Add Customer**: Searchable table/card list of saved customers with `+91` phone numbers, voice aliases, 1-tap **Copy**, direct **Call** links, and an inline **Add Customer** form.

### 6. Galla (Daily Summary), Inventory & Wholesale Suppliers
- **Aaj Ka Galla**: Live daily KPIs for Total Sales, Cash in Galla, UPI/Online, New Udhaar Today, and Bill Count.
- **Add Item & Add Supplier**: Shop members can add new catalog items (name, MRP, unit, GST %, stock, reorder threshold, voice aliases, and optional wholesale supplier) directly in **Galla & Stock**; shop owners can add wholesale suppliers with `+91` WhatsApp numbers.
- **Low-Stock Restock Queue & Inventory**: Supplier-grouped queue (plus an Unassigned Supplier bucket) with 1-click WhatsApp ordering, `All` / `Low Stock` filters, and `+10` quick-restock buttons.

### 7. Dual-Engine Voice Read-Back & WhatsApp Links
- Speaks confirmations in clear Hinglish/Hindi via optional **Gemini TTS** (`/api/tts`) with automatic fallback to browser Indian voices (`en-IN` / `hi-IN` with Devanagari conversion), plus a **Mute/Voice On** header button and **Replay** control.
- Generates 1-click `wa.me` WhatsApp receipts, *khata* payment reminders, and supplier restock order messages branded with your actual shop name.

---

## Multi-Worker Shop Accounts & Onboarding

1. **Owner Creates a Shop**: Open the app -> switch to **Create Shop** -> enter your Shop Name, Owner Name, Username, and Password (or sign in with Google and complete shop creation). Your clean shop opens immediately with the built-in **Walk-in Cash Customer**.
2. **Add Real Shop Data**:
   - Add wholesale suppliers and inventory items in **Galla & Stock** (or dictate new items right at the Counter and save them to the catalog on the spot).
   - Add regular *khata* customers with phone numbers and voice aliases in **Khata**.
3. **Invite Counter Workers**: Tap **Team** in the header to view or copy the shop's `BOL-XXXXXX` Invite Code. Workers open the app, select **Join Shop**, enter the Invite Code along with their username and password, and immediately share live inventory, *khata*, and daily *galla* totals.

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
        Real-Time Shared Cloud Firestore (Shop-Scoped)
```

---

## Quick Start: Option 1 — Docker (Recommended)

### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running.
- `firebase-applet-config.json` configured for your Firebase project (Email/Password and/or Google sign-in enabled in Firebase Console, plus `firestore.rules` deployed).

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

To enable **Gemini Flash-Lite** AI voice parsing and **Gemini TTS** voice read-back:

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

### Switching Between Gemini LLM and Offline Parser
- Use the **Gemini LLM | Offline** toggle at the top of the **Voice Scratchpad** card.
- If `GEMINI_API_KEY` is not configured, BolBahi automatically uses the built-in **Offline Local** Hinglish parser and browser Indian voices.

---

## Sample Voice Commands

Type, paste, or dictate commands into the **Voice Scratchpad** once you have added your items and customers:

- **Split Cash + Udhaar Sale**: `Rajesh Sharma ke khate mein 5 kilo atta, 2 litre tel, aur 1 namak likho, 300 cash diye baaki udhaar`
- **Multi-Line Bulleted Dictation (Wispr Flow Style)**:
  ```text
  Rajesh Sharma ko:
  - 5 kg aata
  - 3 liter tel
  - 2 kg aloo
  - 300 cash
  ```
- **Live Voice Edit on an Active Draft**: `Tel 155 rupaye kar do` or `Atta 3 kilo kar do`
- **Confirm / Cancel Draft**: `Haan, bhej do` / `Cancel kar do`
- **Restock Ordering**: `Aaj kya mangwana hai?`, `20 kilo atta aur 10 litre tel mangwa lo`, `Atta 25 kilo kar do`, `Tel hata do`
- **Khata & Galla Queries (0-Token Local)**: `Rajesh Sharma ka kitna baaki hai?`, `Aaj ka galla batao`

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
├── firebase-applet-config.json     # Firebase Web SDK & Firestore database config
├── firebase-blueprint.json         # Firestore entity & collection schema blueprint
├── firestore.rules                 # Multi-worker shop RBAC & data validation rules
├── firestore.rules.test.ts         # Automated Firestore rules assertions
├── FEATURES.txt                    # Exhaustive feature specification
├── server.ts                       # Express API server + Vite dev / dist static serving
├── shared/
│   ├── types.ts                    # Shared TypeScript interfaces
│   ├── shopUtils.ts                # Date key & shop-scoped document ID helpers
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
    ├── App.tsx                     # Root state, Auth/Firestore sync, undo timer, voice orchestration
    ├── firebase/
    │   ├── config.ts               # Firebase Auth + Firestore initialization & error diagnostics
    │   └── shopService.ts          # Shop creation, invite join, team roster, billing, inventory & khata writes
    ├── utils/
    │   ├── authHelpers.ts          # Username/password normalization, invite codes, auth error mapping
    │   └── voiceAndWhatsapp.ts     # TTS playback & real-shop WhatsApp deep-link builders
    └── components/
        ├── AuthScreen.tsx          # Sign In, Create Shop, Join Shop & Google auth screen
        ├── Header.tsx              # Sticky header, parser badge, Team roster, Mute & Sign Out
        ├── ShopTeamModal.tsx       # Invite code sharing, rotation, member roster & worker removal
        ├── BottomNav.tsx           # Mobile bottom navigation bar
        ├── CounterTab.tsx          # Main counter workspace + recent bills feed
        ├── VoiceScratchpad.tsx     # Dictation box, mic, mode toggle & auto-submit
        ├── DraftBillCard.tsx       # Unconfirmed draft bill, disambiguation, inline rate, low-stock preview
        ├── LowStockAlertBanner.tsx # Post-confirm low-stock alert & 1-click restock draft trigger
        ├── RestockDraftCard.tsx    # Editable supplier-grouped restock draft & WhatsApp/receive actions
        ├── KhataTab.tsx            # Credit ledger, customer directory, add customer, settle payment
        ├── GallaStockTab.tsx       # Daily sales KPIs, add item/supplier, supplier restock queue & inventory
        └── ErrorBoundary.tsx       # Crash recovery UI
```

---

## Testing & Build Verification

```bash
# Build production frontend bundle
npm run build

# Run TypeScript type check
npm run lint

# Lint Firestore security rules
npx eslint firestore.rules

# Run unit tests (bill math, Trie/Levenshtein, Wispr Flow lists, restock, auth, WhatsApp, rules)
npx tsx --test firestore.rules.test.ts server/utils/bolbahi.test.ts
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
- **Username/password sign-in reports Email/Password is not enabled**: Enable **Email/Password** in Firebase Console -> Authentication -> Sign-in method (Google Sign-In works immediately alongside it).
- **Port 3000 already in use**: Stop the other process on port `3000`, or map a different host port in `docker-compose.yml` (e.g., `"3001:3000"`) or run `PORT=3001 npm run dev`.
- **Docker build fails on Windows**: Ensure Docker Desktop is open and running before executing `docker compose up --build`.
- **Microphone button says Web Speech API is unavailable**: Some browsers or iframes restrict Web Speech API. Dictate directly into the text box with Wispr Flow or type commands manually.
