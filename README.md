# Reonic Field · Live On-Site Interview Copilot

**A mobile-first React field app designed for residential solar PV & heat pump consultants to capture verified site data, catch expensive installation hazards in real time, and close quotes on the first visit.**

> **Role & Attribution:** UI/UX Design & Frontend Engineering by **Denys** · Built with team **HE4TPUMPERS** for the **Reonic Site Visit Copilot** track at **Big Berlin Hack 2026**.  
> This standalone repository packages the smartphone field app with an **in-browser deterministic decision & rules engine** (`src/engine/`) and curated German residential site-visit fixtures so anyone can explore the complete interactive UX without backend infrastructure or API keys.

---

## The Design Problem

During residential PV and heat-pump site inspections, junior and experienced consultants walk dark basements, steep stairs, and tight utility rooms while conversing with homeowners. Traditional checklists fail on site:
- Missing photos (such as the house connection box / HAK) or blurry/glare-covered meter shots aren't caught until days later in the office.
- Costly surprises — **€2,500–€4,500 legacy screw-fuse meter cabinets**, **corrugated asbestos roofs (TRGS 519)**, **< 5 m neighbor noise setbacks (TA Lärm)**, or **64 cm doorways** — derail quotes and force expensive second visits.
- Homeowners often misremember equipment (e.g., claiming a hot water storage tank exists when the basement actually has a wall-hung combi boiler).

## UX Principles & Key Features

1. **Calm Field Ergonomics (`412px` Smartphone Shell)**
   - High-contrast light field palette (`#fafbfd` / `#ffffff`) designed for readability in bright daylight and dim basements, centered in a `412px` mobile frame on desktop and edge-to-edge on smartphones.
   - Thumb-zone bottom capture dock (**Timeline**, **Live Camera FAB**, **Mic / Mute**) keeps primary capture actions one tap away.
2. **Pre-Shutter Quality Coaching (`cameraEngine.js`)**
   - Live `160px` canvas sampling checks **brightness**, **near-white glare ratio**, and **Laplacian sharpness variance** before the shutter is even pressed — warning consultants immediately (*"Too dark — turn on light"*, *"Strong glare — tilt slightly"*).
3. **One-at-a-Time Non-Intrusive Nudges**
   - Surfaces only the single highest-priority blocker in a dismissible top strip while capturing, never blocking the checklist flow.
4. **Evidence-Grounded Checklist & Conflict Resolution (`ChecklistPanel.jsx`)**
   - Every filled answer links directly to its **photo thumbnail** or **verbatim timestamped transcript quote**.
   - Speech-vs-photo contradictions are flagged clearly so the consultant can inspect both sources and apply a **Human Override** (which always wins without erasing raw evidence).
5. ***"Before You Leave"* Blocker Triage (`GuidancePanel.jsx`)**
   - Prioritized pre-departure gate grouping **Retake Photos**, **High-Cost Risks** (with EUR cost-impact pills and DIN/VDE/TRGS norm lookups), **Conflicts**, **Missing Required Photos** (prioritizing HAK), and **Next Questions**.
6. **Dual Signatures, Magic Upload Links & Handoff (`SignHandoffView.jsx`, `FollowUpSheet.jsx`)**
   - Touch/pointer signature canvases for both Consultant (`User`) and Homeowner (`Customer`), homeowner SMS upload link generator for missing photos, offline IndexedDB capture queue (`offlineQueue.js`), and one-click **Markdown Handoff Dossier** export.

---

## 6-Screen User Flow

```
[1. Your Visits] ──▶ [2. Hardware & Consent Check] ──▶ [3. Quiet Live Capture]
                                                               │
[6. Handed Off]  ◀── [5. Quote Readiness & Dual Sign] ◀── [4. Before You Leave]
```

---

## What You Can Try in This Interactive Demo

Three realistic German site visits are pre-loaded in browser `localStorage`:

1. **`Family Wagner · Old Town` (Active · High Risks & Conflicts)** — Flagship walkthrough:
   - Inspect **62 checklist items** across PV & Heat Pump blocks with real site photos and a 127-segment interview transcript.
   - Tap **Finish** (or the red blocker pill) to enter **Before You Leave**:
     - See the **dark basement retake alert** (`IMG_6302.jpg`), **corrugated asbestos roof** (`TRGS 519`, €5,000–€15,000+), **wooden screw-fuse meter cabinet** (€2,500–€4,500), and **missing HAK photo**.
     - Click **Resolve Conflict** on *"How is hot water supplied?"* (homeowner recalled a big tank vs. basement photo showing a wall-hung gas combi boiler).
     - Click **Research norm** on any hazard to query regulatory guidance (`TRGS 519`, `VDE-AR-N 4100`, `TA Lärm`, `§ 14a EnWG`).
2. **`Family Becker` (In Review · Ready for Homeowner Signature)**
   - Consultant signatures are already captured (`1/2`). Open **Before You Leave → Continue to handoff**, draw the homeowner signature on the canvas, and click **Sign & Send to Planning**.
3. **`Weber Residence` (Finalized)**
   - Complete PV + Battery dossier with `2/2` signatures and green `Finalized` status.
4. **Live Capture & Demo Controls**
   - Start a brand-new site visit with real browser **Camera + Microphone** checks, take/upload a photo, record a voice note or quick field note, test the **2FA modal** (top-right user badge with prefilled dev code `482910`), or click **Reset Demo** in the top bar anytime.

---

## Tech Stack

- **UI:** React 18, vanilla CSS design system (`styles.css`), custom SVG icon set (`icons.jsx`)
- **Browser Hardware & Offline:** `getUserMedia` + Canvas frame metrics (`cameraEngine.js`), Web Audio API RMS meter + Web Speech API + 24 kHz mono WAV encoder (`audioEngine.js`), IndexedDB offline sync queue (`offlineQueue.js`)
- **In-Browser Deterministic Engine:** Strict TypeScript checklist visibility evaluator, conflict arbiter, and EUR hazard rules engine (`src/engine/`)
- **Bundler:** `esbuild` producing a single self-contained `dist/index.html` + optimized static JPEG assets (`dist/demo-photos/`)

---

## Run Locally

```bash
npm install
npm run preview
```

Then open `http://localhost:4173` in Chrome, Edge, or mobile Safari.

## Deploy Your Own Copy (Vercel / Netlify)

1. Push this folder as its own GitHub repository:
   ```bash
   git init
   git add .
   git commit -m "Initial portfolio release: Reonic Field On-Site Copilot"
   git branch -M main
   git remote add origin https://github.com/<your-username>/reonic-onsite-copilot.git
   git push -u origin main
   ```
2. Import the repository into **Vercel** or **Netlify** — `vercel.json` and `netlify.toml` are already configured (`npm run build` → `dist/`).
