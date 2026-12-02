# PULSE RUSH — Pre-Build Plan: Release, Traction, Autonomous Monetization & 90-Day Economics

**Status:** Pre-Build Plan & Rubric Gate (Milestone M1)  
**Target Product:** `PULSE RUSH` — One-Thumb Deterministic Neon Rival Arcade PWA  
**Quantitative Model:** Reproducibly verified by `scripts/project_economics.py` (`--mode survey2 --verify` & `--mode pure --verify`)  
**User Activation Runbook:** `docs/USER_HANDOFF_CHECKLIST.md`

---

## Executive Summary

`PULSE RUSH` is a mobile-first (`9:16`), zero-install HTML5 Canvas arcade game engineered for sub-second viral link duels (`/?duel=<base64url_payload>`) and autonomous dual-mode monetization (`sandbox` for Day-0 automated verification, `live` for commercial revenue).

1. **Pillar 1 — Phased Release Destination Strategy:**
   - **Day 0 (Autonomous Live Release):** **GitHub Pages** (`https://rocksfun.github.io/pulse-rush/`) deployed automatically via GitHub Actions (`.github/workflows/deploy.yml`) in **Sandbox Mode** (`?monetization=sandbox` / unset live keys), strictly scoped away from commercial checkout to comply with GitHub Pages terms of service.
   - **Phase A (Commercial Production Target — User-Activated):** **Cloudflare Pages** (`$0` Free Commercial Tier, unlimited static bandwidth, 500 builds/month) + **Cloudflare Workers + D1 (SQLite)/KV** (`worker/`, `wrangler.toml`, `100,000 req/day` free) on a custom domain (`~$10–$15/yr`).
   - **Phase D (Week 2–3 Expansion — Gated):** **Telegram Mini Apps** (Stars `XTR` + Adsgram), **Capacitor Native iOS/Android** (AdMob / AppLovin MAX + APNs/FCM, gated on Web `D1 >= 35%` and `K >= 0.70`), and separate discovery portal builds (**itch.io**, **CrazyGames**, **Poki**).
2. **Pillar 2 — Traction & Viral Rival Loop (`K >= 0.80`):**
   - Every run is deterministic via Mulberry32 PRNG (`src/prng/`), encoding a compact ghost replay into a shareable `/?duel=<base64url_payload>` URL alongside a UTC `DAILY #N` global seed (`/?mode=daily`), Wordle-style emoji grid, 9:16 PNG Taunt/Victory card, and persistent Head-to-Head Rival Ledger.
   - External distribution pairs high-contrast 15-second vertical short-form clips (98% choke / 1px graze hooks), 20–50 micro-creators (`$50–$150` flat + `15%` affiliate bounty), and TikTok Spark Ads / Meta CAPI with strict stop-loss rules (`CPI <= $0.22`, `D0–D3 ROAS >= 1.0x`).
3. **Pillar 3 — Autonomous Monetization Architecture:**
   - **Dual-mode adapters (`AdAdapter`, `IAPAdapter`)** execute end-to-end autonomously in both `sandbox` (3-second interactive test ad overlay + Sandbox Checkout modal) and `live` (AdSense H5 `adBreak()` / Playgama GAM MCM / AppLixir + Stripe Checkout Apple Pay / Google Pay / Stripe Link + `/api/webhook` HMAC-signed D1 entitlements).
   - **4 Canonical SKUs (`$4.99–$9.99`):** `ad_free_pass` (`$4.99`), `rival_pro_bundle` (`$7.99`), `season_pass` (`$9.99`), and `revive_tokens_15` (`$4.99`), yielding a `$7.49` blended Base AOV (`25% / 25% / 35% / 15%` mix) and eliminating sub-$2 micro-SKUs penalized by Stripe's `$0.30` fixed fee.
4. **Honest `$1M` in `< 3 Months` Evaluation:**
   - Under `scripts/project_economics.py` (`--mode survey2`), the **Base ($1M Target Path)** achieves **$1,139,732 Full-Cohort 90d LTV Gross Revenue** (**$1,096,779** Web-Direct Stripe Net / **+$818,836** Post-UA Margin; or **$1,057,978** Net / **+$780,035** Post-UA under a `13.14%` Multi-Channel fee stress test; uncalibrated `--mode pure` yields **$1,273,370** Gross).
   - **Timing & Cashflow Disclosures:** Because `55.61%` of Base cohorts arrive in Days 60–89, strict DAU-weighted in-window `[0..89]` realization gives **$943,286 Gross** (`$425,582` in-window IAP vs `$622,028` full-cohort 90d LTV IAP, with **`$196,446`** trailing into Days 90–120). Reaching `$1M+` inside `<90 days` is **explicitly conditional**: it requires sustaining **`K >= 0.75–0.80`**, **`D1 >= 35%`**, blended **`ARPDAU >= $0.077`**, front-loaded D0–D3 IAP (`>= 51.3%` of cohort IAP converting in D0–D3), and **`$30k–$50k` initial working capital** (to absorb the `-$11,296` Day-23 Web-Only or `-$25,710` Day-45 Multi-Channel payout-lag cashflow trough across `$277,942` cumulative UA, or pacing Month 2–3 peak UA behind Month-1 ad settlements / backing with a `$50k–$75k` revolving credit facility)—or hitting an organic **`K >= 1.00`** breakout (`$2,265,416` Gross on `$37,440` seed UA). Without virality (`K = 0.45` Conservative web-only), 90-day revenue is **$24,343 Gross** (**+$18,331** Post-UA).

---

## 1. Game Design & Technical Architecture Summary (`PULSE RUSH`)

### 1.1 Core Gameplay Loop (20–60s Runs, Zero Tutorial Wall)
- **Presentation & Input:** Zero-dependency TypeScript + HTML5 Canvas 2D fixed-timestep (`60 Hz` logic update, interpolated render) vertical `9:16` neon arcade track, styled to `100dvh` with `touch-action: none` and CSS safe-area insets.
- **One-Thumb Snap-Dash Mechanic:** The Pulse Orb auto-ascends up a neon lane populated by oscillating **Phase Gates** and **Laser Edges**. Tapping anywhere triggers an instantaneous lateral **Snap-Dash** (`MENU -> PLAYING -> REVIVE_OFFER -> GAME_OVER`) with Web Audio API procedural pentatonic synth feedback and Vibration API haptics.
- **Timing Grades (`TimingGrade`):**
  - `PERFECT` (`±40ms` center alignment): `3x` combo multiplier, ascending pentatonic harmonic chime, radial shockwave, brief speed surge.
  - `GOOD` (safe gate clearance): standard score increment, combo maintained or reset to `1x` off-peak.
  - `GRAZE` (`<8px` laser near-miss): `+150` clutch bonus + directional spark burst.
  - `MISS` (collision): `250ms` slow-motion shatter -> `REVIVE_OFFER` (once per run via Rewarded Ad or Revive Token) or `<0.2s` 1-tap instant retry.

### 1.2 Rival & Viral Mechanics
- **Deterministic Seed PRNG (`src/prng/`):** Mulberry32 PRNG guarantees identical gate phases and hazards for any given seed string (`classic`, `DAILY #N` UTC `YYYY-MM-DD`, or shared duel seed).
- **Async Rival Ghost Replay (`src/rival/`):** Compact delta-encoded integer checkpoint array (`y`-progress / gate timestamps) serialized into `/?duel=<base64url_payload>` alongside `seed`, `rivalName`, and `rivalScore`. During gameplay, a translucent Rival Ghost orb races live beside the player with a real-time `[data-testid="hud-rival-delta"]` indicator and persistent Head-to-Head Rival Ledger (`localStorage` + optional `/api/duel` sync).
- **Zero-Friction Social Share (`src/share/`):** Wordle-style emoji run summary (`[data-testid="emoji-preview"]`) for 1-tap clipboard copy, plus a Canvas-rendered `9:16` PNG Taunt/Victory card dispatched via `navigator.share` (with download/copy fallback).

### 1.3 Interface, URL & Testability Contracts (Canonical)
All URL routes, TypeScript contracts, and DOM testability selectors match `PROJECT.md` verbatim:

- **Canonical URL Routes:**
  - `/` — Default entry launching directly into ready-to-play `MENU` state (`TAP TO RUSH`, `DAILY #N`, `SHOP`, `RIVALS`).
  - `/?mode=daily` — Forces UTC `YYYY-MM-DD` global daily challenge seed.
  - `/?duel=<base64url_payload>` — Decodes `{ v: 1, seed: string, rivalName: string, rivalScore: number, checkpoints: number[] }`, opens `[data-testid="rival-banner"]` (`"Beat <rivalName>'s <rivalScore>!"`), and spawns the live Ghost orb.
  - `?monetization=sandbox` — Explicitly activates Sandbox Mode (also active automatically whenever `VITE_STRIPE_PUBLISHABLE_KEY` / `VITE_AD_CLIENT_ID` are unset).
- **Core TypeScript Contracts (`src/contracts/types.ts`):**
  - `GameState`: `'MENU' | 'PLAYING' | 'REVIVE_OFFER' | 'GAME_OVER'`
  - `TimingGrade`: `'PERFECT' | 'GOOD' | 'GRAZE' | 'MISS'`
  - `RunSummary`: `{ seed: string; mode: 'classic' | 'daily' | 'duel'; score: number; gatesCleared: number; maxCombo: number; perfectCount: number; grazeCount: number; grades: TimingGrade[]; checkpoints: number[]; rivalDelta?: number; timestamp: number }`
  - `SkuId`: `'ad_free_pass' | 'rival_pro_bundle' | 'season_pass' | 'revive_tokens_15'`
  - `EntitlementState`: `{ adFree: boolean; rivalPro: boolean; seasonPass: boolean; reviveTokens: number; unlockedSkins: string[]; activeSkin: string; signature: string }`
  - `AdPlacement`: `'rewarded_revive' | 'rewarded_double_daily' | 'interstitial_post_run'`

| Surface / Flow | Required `data-testid` Selectors |
|---|---|
| **Root / Viewport** | `[data-testid="game-root"]`, `[data-testid="game-canvas"]` |
| **HUD** | `[data-testid="hud-score"]`, `[data-testid="hud-combo"]`, `[data-testid="hud-rival-delta"]`, `[data-testid="hud-tokens"]` |
| **Menu / Mode** | `[data-testid="btn-play"]`, `[data-testid="btn-daily"]`, `[data-testid="btn-shop"]`, `[data-testid="btn-rivals"]`, `[data-testid="rival-banner"]` |
| **Revive Offer** | `[data-testid="revive-modal"]`, `[data-testid="btn-revive-ad"]`, `[data-testid="btn-revive-token"]`, `[data-testid="btn-revive-skip"]` |
| **Game Over** | `[data-testid="gameover-modal"]`, `[data-testid="final-score"]`, `[data-testid="btn-retry"]`, `[data-testid="btn-share-challenge"]`, `[data-testid="btn-share-card"]`, `[data-testid="emoji-preview"]` |
| **Shop & Sandbox Monetization** | `[data-testid="shop-modal"]`, `[data-testid="sku-ad_free_pass"]`, `[data-testid="sku-rival_pro_bundle"]`, `[data-testid="sku-season_pass"]`, `[data-testid="sku-revive_tokens_15"]`, `[data-testid="btn-close-shop"]`, `[data-testid="ad-overlay"]`, `[data-testid="ad-countdown"]`, `[data-testid="btn-ad-claim"]`, `[data-testid="checkout-modal"]`, `[data-testid="btn-checkout-confirm"]`, `[data-testid="btn-checkout-cancel"]`, `[data-testid="checkout-status"]` |

### 1.4 Repository & Edge Architecture Map
- **Frontend Modules:** `src/contracts/`, `src/prng/`, `src/audio/`, `src/engine/`, `src/rival/`, `src/share/`, `src/monetization/`, `src/telemetry/`, `src/ui/`, `src/main.ts`, `src/styles.css`.
- **PWA & Static Assets:** `public/manifest.json`, `public/sw.js`, `public/icons/` (generated vector/raster PNGs, zero placeholders), `index.html`.
- **Commercial Edge Backend:** `worker/` (Cloudflare Workers + D1/KV API), `wrangler.toml`.
- **Build & Base Path Discipline:** `vite.config.ts` parameterizes `base` via `VITE_BASE_PATH` (`/pulse-rush/` for GitHub Pages subpath; `/` for Cloudflare Pages custom domain). Because Vite copies `public/` verbatim without rewriting `base`, M2 PWA deliverables must use `./` relative paths in `public/manifest.json` (`start_url`, `scope`, `icons[].src`) and `self.registration.scope` resolution in `public/sw.js` so offline PWA installability works on both `/pulse-rush/` and `/`. Total initial JS/CSS/PWA payload budget is **`< 2 MB`** (procedural synth + Canvas vectors, zero heavy external assets), ensuring `<1.5s` mobile 4G load and automatic compliance with Poki (`<8 MB`) and CrazyGames (`<50 MB`).

---

## 2. Pillar 1 — Release Destination Strategy & Verified Platform Gates

### 2.1 Phased Rollout Architecture & Go/No-Go Expansion Gates

1. **Day 0 — Autonomous Live Release (GitHub Pages — Sandbox Mode):**
   - **Destination:** `https://rocksfun.github.io/pulse-rush/` deployed via `.github/workflows/deploy.yml` using authenticated GitHub CLI (`rocksfun`).
   - **Scope & Policy Compliance:** Runs exclusively in **Sandbox Mode** (`?monetization=sandbox` / unset live keys) with offline PWA caching (`manifest.json`, `sw.js`), full URL-encoded async Rival Ghosts, and simulated Rewarded Ads / Sandbox Checkout. GitHub Pages is explicitly restricted to non-commercial showcase/testing per GitHub Pages Acceptable Use / Terms of Service—no live Stripe keys or commercial e-commerce run on `github.io`.
   - **Timeline:** 0-day review gate; immediately live and E2E-verifiable on Day 0.

2. **Phase A — Commercial Production Target (Cloudflare Pages + Workers + D1 — User-Activated):**
   - **Destination:** Custom domain (`~$10–$15/yr`) fronted by **Cloudflare Pages** (`$0` Free Commercial Tier: explicitly permits commercial apps, unlimited static bandwidth/requests, 500 builds/month, automatic TLS/SSL) + **Cloudflare Workers & D1 (SQLite) / KV** (`wrangler.toml`, `100,000 req/day` free).
   - **Why Cloudflare Pages (vs alternatives):** Zero commercial usage restriction on the free tier and native edge Workers integration for Stripe webhook verification, signed entitlements, and daily leaderboard storage.
   - **Mandatory Worker `/api/*` Routing & Compliance Shell:** `wrangler.toml` (and/or Cloudflare Dashboard *Workers Routes*) **must bind `routes = ["<your-domain>/api/*"]`** to the Worker so `/api/*` requests route to the edge backend rather than Cloudflare Pages static file hosting. The Pages bundle must also serve mandatory compliance/legal pages (`/privacy`, `/support`, plus semantic HTML landing, Daily Leaderboard, How-to-Play, and Changelog pages) required by AdSense H5, Stripe, Apple App Store, and Google Play.
   - **Activation Commands (run by user per `docs/USER_HANDOFF_CHECKLIST.md`, with `wrangler.toml` `routes = ["<your-domain>/api/*"]`):**
     ```bash
     npx wrangler d1 create pulse-rush-db
     npx wrangler d1 execute pulse-rush-db --remote --file=worker/schema.sql
     npx wrangler deploy
     VITE_BASE_PATH=/ npm run build && npx wrangler pages deploy dist --project-name=pulse-rush
     ```

3. **Phase D — Week 2–3 Revenue-Multiplier Expansion (Gated):**
   - **Quantitative Go/No-Go Expansion Gate:** Do **not** wrap Capacitor native binaries or scale paid UA beyond a `$5,000` initial validation test until Phase A Web telemetry confirms:
     - **`D1 Retention >= 35%`**, **AND**
     - **Viral `K-Factor >= 0.70`**, **AND**
     - **Paid UA validation `CPI <= $0.22`** with **`D0–D3 ROAS >= 1.0x`**.
   - **Channel D1 — Telegram Mini Apps (Week 2):**
     - Integrates `telegram-web-app.js` bridge onto the same Cloudflare Pages HTTPS origin.
     - Digital goods must use **Telegram Stars (`XTR`)** (`~$0.02` consumer / `~$0.013` developer payout, `~35%` effective platform/store spread, **1,000-Star minimum** withdrawal and **21-day hold** paid in TON/GRAM via Fragment).
     - Rewarded video via **Adsgram** (`~96%` fill, **$10 USDT minimum** monthly payout on TON).
   - **Channel D2 — Native iOS & Android via Capacitor (Week 2–3):**
     - Wraps the identical Vite bundle with `@capacitor/ios` and `@capacitor/android` to unlock **$20–$50 US Rewarded Video eCPM** (AdMob / AppLovin MAX) and native APNs/FCM daily-streak push notifications.
     - **Apple App Store (`$99/yr`):** Enroll in **App Store Small Business Program** (**15% fee** `<$1M/yr`), ~24–48h App Review, ~33–45 day post-fiscal-month payout lag. **Guideline 4.2 Minimum Functionality mitigation:** bundle native Capacitor Haptics, offline asset cache, APNs push notifications, and Sign in with Apple so the app is clearly distinct from a bare bookmark wrapper.
     - **Google Play Store (`$25` one-time):** Enroll in **15% Service Fee Account Group** (first `$1M/yr`). **Closed Testing Gate:** Personal developer accounts created on/after Nov 13, 2023 **must run a Closed Test with >= 12 opted-in testers for 14 consecutive days** before Production Access review (Organization accounts with a verified **D-U-N-S number** are exempt).
   - **Channel D3 — HTML5 Discovery Portals (Week 3+ Separate Builds):**
     - **itch.io:** Instant upload, configurable **10% default open rev-share** + direct Stripe/PayPal payouts.
     - **CrazyGames:** 7–21 day Basic Launch (`ads off` test -> full release), ~50% rev-share, **strictly prohibits third-party ad tags and external Stripe/IAP links** (must ship a CrazyGames-SDK-only build variant), €100 minimum payout via Tipalti NET 60.
     - **Poki:** Invite/curated review, **strict `< 8 MB` bundle & zero external network requests** (no third-party analytics/ads/Stripe), 2–3 week soft launch, 100% direct / 50% Poki-sourced traffic split.

### 2.2 Complete Verified Platform Policy, Fee & Review Gate Matrix

| Platform / Channel | Setup Fee | Platform / Tx Cut | Review Gate & Timeline | Mandatory Policy / SDK Rules | Payout Threshold & Lag | KYC / Tax Required |
|---|---|---|---|---|---|---|
| **GitHub Pages (Day-0 Sandbox)** | `$0` | N/A (Non-commercial) | 0d (CI auto-deploy) | Strictly Sandbox Mode only; no commercial checkout per GH Pages TOS | N/A | Authenticated `gh` (`rocksfun`) |
| **Cloudflare Pages + Workers/D1** | `$0` (+ `~$12/yr` domain) | `$0` (100k req/day free) | 0d | Commercial apps explicitly allowed; custom domain + SSL Full Strict | N/A (hosting) | Cloudflare account + domain registrar |
| **Stripe Checkout (Web Direct)** | `$0` | `2.9% + $0.30` US (`5.90%–8.91%` on `$4.99–$9.99`; `+1.5%` intl, `+1.0%` FX) | Instant–48h KYC | Enable Apple Pay (`.well-known` file), Google Pay, Link; webhook HMAC | Rolling 2–7d bank transfer | Legal name/EIN/SSN, Gov ID, Bank routing |
| **Google AdSense H5 / GAM MCM / AppLixir** | `$0` | AdSense ~32% rev-share (eCPMs quoted net) | Site approval + manual **H5 Games Beta allowlist**; AppLixir `>=5k DAU` | HTML landing/leaderboard/privacy shell required (anti low-value-content); `ads.txt` | `$10` address PIN; `$100` payout min (monthly 21st–26th) | W-9 / W-8BEN, Gov ID, physical address |
| **Telegram Mini Apps (Stars + Adsgram)** | `$0` | `~35%` Stars spread (`~$0.013/Star`); Adsgram net | Instant via `@BotFather` | Digital goods **must** use Stars (`XTR`); TON Connect wallet for payouts | Stars: **1,000-Star min + 21d hold**; Adsgram: **$10 USDT** monthly | TON Wallet + Fragment KYC |
| **Apple App Store (Capacitor iOS)** | `$99/yr` | **15%** Small Business (`<$1M/yr`), 30% above | 24–48h review; **Guideline 4.2** native value-add | Native haptics, offline cache, APNs, Apple Sign-In; StoreKit 2 for in-app digital goods | `$10`–`$150` min; **~33–45d** post-fiscal-month lag | Gov ID, 2FA, Paid Apps, W-9/W-8BEN, D-U-N-S (org) |
| **Google Play (Capacitor Android)** | `$25` once | **15%** Account Group (first `$1M/yr`) | **12 testers × 14d** closed test (personal post-Nov 2023); Org w/ D-U-N-S exempt | Non-prepaid card; Google Play Billing; Android SDK / JDK 17 release AAB | `$1`–`$100` min; monthly ~15th | Gov ID + Android QR KYC, W-9/W-8BEN |
| **itch.io / CrazyGames / Poki** | `$0` | itch 10%; CG ~50%; Poki 50% (100% direct) | itch 0d; CG 7–21d; Poki curated + 2–3w soft launch | CG/Poki **forbid 3rd-party ads & external Stripe**; Poki requires `<8 MB` & **0 external requests** | CG €100 Tipalti NET 60 | Payout / Tipalti tax forms |

---

## 3. Pillar 2 — Traction Strategy & Viral Funnel (`K >= 0.80`)

### 3.1 Why Zero-Install Link Physics Matter
Traditional mobile app ads lose 60–80% of clicks at the App Store install wall (`100+ MB` download, Apple ID password, delayed start). `PULSE RUSH` loads in **`< 1.5s`** directly inside the TikTok/Instagram/iMessage/Telegram in-app browser via `/?duel=<base64url_payload>` with zero install friction.
- **Historical Analogues:** *Wordle* scaled from 90 to 2M+ DAU in ~60–90 days using two primitives—a single global UTC daily puzzle and a spoiler-free emoji share grid. *Catizen* scaled into tens of millions of players inside Telegram via zero-install chat challenges. `PULSE RUSH` fuses both into a 30-second reflex rival duel.

### 3.2 In-Game Viral Loop Mechanics (1:1 Mapped to `PROJECT.md`)
1. **Instant Rival Challenge Landing (`F5`, `[data-testid="rival-banner"]`):** Clicking `/?duel=<base64url_payload>` opens directly onto the ready-to-play track with `"Beat <rivalName>'s <rivalScore>!"` and zero tutorial walls.
2. **Live Translucent Ghost Orb (`F5`, `[data-testid="hud-rival-delta"]`):** The challenger's delta-encoded checkpoints render as a glowing rival orb racing in real time alongside the player, converting solitary arcade runs into visceral revenge duels.
3. **Sub-0.2s Instant Retry (`F3`, `[data-testid="btn-retry"]`):** Eliminates downtime between attempts so players stay in the "one more try to beat my friend" dopamine loop (`5–8` runs/session).
4. **Wordle-Style Emoji Log & 9:16 PNG Taunt Card (`F6`, `[data-testid="btn-share-challenge"]`, `[data-testid="btn-share-card"]`, `[data-testid="emoji-preview"]`):** One tap after beating or choking against a rival copies a compact emoji streak + `/?duel=...` link or opens the native `navigator.share` sheet with a Canvas-rendered `9:16` score card.
5. **Global UTC Daily Seed (`F2`, `F6`, `/?mode=daily`, `[data-testid="btn-daily"]`):** `DAILY #N` forces a deterministic global seed every 24h at `00:00 UTC`, driving daily streak retention and cross-friend score comparison.

**Viral Offspring Timing Model:** Based on instant-play web link sharing latency, each infected cohort spawns `K` new users distributed **`55%` on `D+1`**, **`30%` on `D+2`**, and **`15%` on `D+3`** (verified identically in `scripts/project_economics.py`).

### 3.3 Distribution Channels, Launch Playbook & Paid UA Stop-Loss Rules
- **Week 1 (Organic Seed & Viral Calibration — `$0–$1,500`):**
  - Publish 2–3 daily 15-second vertical `9:16` clips on TikTok, YouTube Shorts, and Instagram Reels using high-tension hooks (*"Choked at 98% against my friend's ghost"*, *"1px laser graze on Daily #42"*).
  - Seed links in `r/WebGames`, `r/iosgaming`, speedrun/arcade Discord servers, and Telegram gaming channels.
  - Measure organic `K-factor` (`duel_accept / run_start` & `share_click / run_end`) and `D1` retention before spending paid UA.
- **Week 2–3 (Micro-Creator Seeding — `$2,500–$5,000`):**
  - Onboard **20–50 micro-creators** (gaming/meme accounts, 10k–150k followers) at **`$50–$150` flat fee + `15%` affiliate bounty per 50k qualified views** with custom `/?duel=` challenge links.
- **Week 3–12 (Paid UA D0–D3 ROAS Compounding Loop):**
  - Convert top-performing organic/creator clips into **TikTok Spark Ads** (`$0.30–$1.15` CPC benchmarks) and **Meta Advantage+ / CAPI** campaigns firing server/client events (`run_start`, `run_end`, `share_click`, `duel_accept`, `ad_offer`, `ad_complete`, `checkout_start`, `iap_success`).
  - **Strict Stop-Loss & Creative-Kill Thresholds:**
    1. **Creative Kill Rule:** Pause any ad creative after `>= 500` clicks if landing **`CPI > $0.22`** or **`share_click` rate `< 4%`**.
    2. **Cohort Stop-Loss Rule & Front-Loaded D0–D3 IAP Gate:** For Base (`CPI = $0.22`, `K = 0.80`), 1 paid user + D1–D3 viral offspring yields **`2.2900` users** and **`2.7670` DAU-days** over D0–D3 (`$0.0971` net Ad revenue = `44.1%` of CPI). Achieving **`D0–D3 ROAS >= 1.0x`** requires **`$0.1229` net IAP in D0–D3 (`51.3%` of the cohort's entire 90-day `$0.2395` net IAP)** via front-loaded starter offers (`ad_free_pass`, `revive_tokens_15`). Under flat DAU-weighted IAP accrual (`$0.0743` net IAP in D0–D3), D0–D3 unit ROAS is **`0.779x < 1.0x`**; therefore, early UA gating tracks **`D0–D3 Stripe IAP + D1/D3 retention`** against the front-loaded payback curve (pausing if blended `D0–D3 ROAS < 1.0x` on front-loaded starter conversion or `D1 retention < 30%`) rather than blindly freezing on flat-DAU assumptions.
    3. **Working Capital Reinvestment & Payout-Lag Buffer:** Base Scenario total UA (`$277,942` across 90 days, ramping `1,800 -> 26,275/day`) encounters a **`-$11,296` working-capital trough on Day 23** (Web-Only: Stripe 7d initial + 5d rolling, AdSense monthly ~25th next month) and **`-$25,710` on Day 45** (Multi-Channel: adding Apple/Google 45d post-month-end + Telegram 21d hold). Fund launch with **`$30,000–$50,000` initial working capital**—or pace Month 2–3 peak UA behind Month-1 AdSense/Store settlements / backstop with a **`$50,000–$75,000` revolving credit facility**.

---

## 4. Pillar 3 — Autonomous Monetization Architecture

### 4.1 Dual-Mode Runtime (`sandbox` vs `live`) & Complete Env Var Contract
`PULSE RUSH` operates with zero manual intervention in both environments:
- **Sandbox Mode (Default on Day-0 GitHub Pages or `?monetization=sandbox`):** Activates automatically whenever `VITE_STRIPE_PUBLISHABLE_KEY` or `VITE_AD_CLIENT_ID` are unset. Uses a deterministic 3-second interactive Ad overlay and an interactive Sandbox Checkout modal with simulated Apple Pay / Card success & failure paths and HMAC-signed local entitlements.
- **Live Mode (Phase A Cloudflare Production):** Activates automatically when `VITE_MONETIZATION_MODE=live` and live credentials are configured in Cloudflare Pages and Worker secrets.

| Variable Name | Scope | Sandbox Fallback (Unset) | Live Production Role |
|---|---|---|---|
| `VITE_BASE_PATH` | Frontend Build | `/pulse-rush/` (GH Pages) | `/` (Cloudflare Pages custom domain) |
| `VITE_API_BASE_URL` | Frontend Build | `""` (local storage only) | `https://<your-domain>` (Worker API origin) |
| `VITE_MONETIZATION_MODE` | Frontend Build | `sandbox` | `live` |
| `VITE_STRIPE_PUBLISHABLE_KEY` | Frontend Build | Triggers `IAPAdapter` Sandbox | `pk_live_...` Stripe Checkout client key |
| `VITE_AD_CLIENT_ID` | Frontend Build | Triggers `AdAdapter` Sandbox | `ca-pub-...` / Playgama / AppLixir ID |
| `VITE_AD_PROVIDER` | Frontend Build | `sandbox` | `adsense_h5` \| `playgama` \| `applixir` |
| `VITE_APPLIXIR_ZONE_ID` | Frontend Build | Unused | AppLixir zone ID (at `>=5k DAU`) |
| `VITE_ADSGRAM_BLOCK_ID` | Frontend Build | Unused | Telegram Adsgram block ID (Week 2+) |
| `VITE_TELEMETRY_PIXEL_TIKTOK` | Frontend Build | Disabled | TikTok Pixel ID (Phase E Paid UA) |
| `VITE_TELEMETRY_PIXEL_META` | Frontend Build | Disabled | Meta Pixel ID (Phase E Paid UA) |
| `STRIPE_SECRET_KEY` | Worker Secret | Unused | `sk_live_...` creates Checkout Sessions |
| `STRIPE_WEBHOOK_SECRET` | Worker Secret | Unused | `whsec_...` verifies `checkout.session.completed` |
| `ENTITLEMENT_HMAC_SECRET` | Worker Secret | Local dev signing key | `32-byte hex` (`64-char`) signs `EntitlementState.signature` |
| `ALLOWED_ORIGIN` | Worker Secret | `*` in local dev | `https://<your-domain>` CORS allowlist |
| `ADSENSE_CLIENT_ID` | Worker / Config | Unused | Server/ads.txt metadata verification |
| `APPLIXIR_ZONE_ID` | Worker / Config | Unused | Server-side rewarded callback verification |
| `ADSGRAM_BLOCK_ID` | Worker / Config | Unused | Telegram Mini App ad config |
| `TELEGRAM_BOT_TOKEN` | Worker Secret | Unused | `123456:ABC...` bot token from `@BotFather` |
| `TELEGRAM_PAYMENT_PROVIDER_TOKEN` | Worker Secret | Unused | `""` (empty string required for Telegram `XTR` Stars) |
| `CLOUDFLARE_API_TOKEN` | CI / Deploy | Unused | `wrangler` Pages/Worker/D1 deploy token |
| `CLOUDFLARE_ACCOUNT_ID` | CI / Deploy | Unused | Target Cloudflare account ID |
| `CLOUDFLARE_D1_DATABASE_ID` | `wrangler.toml` | Unused | Bound D1 SQLite database ID (`pulse-rush-db`) |
| `BASE_URL` | Smoke-Test CLI | Local/GH Pages preview URL | `https://<your-domain>` passed to Playwright E2E smoke check |

### 4.2 Ad Monetization (`AdAdapter`)
- **Canonical Placements (`AdPlacement`):**
  1. `rewarded_revive`: Offered once per run on `MISS` inside `[data-testid="revive-modal"]` (`[data-testid="btn-revive-ad"]`). Highest opt-in trigger (`~40–60%` when near personal best or rival ghost).
  2. `rewarded_double_daily`: Optional post-run multiplier on `DAILY #N` score/streak points.
  3. `interstitial_post_run`: Shown on `GAME_OVER` strictly with a **cooldown of `>= 3` runs** and **permanently waived** when `EntitlementState.adFree === true` (granted by `ad_free_pass`, `rival_pro_bundle`, or `season_pass`).
- **Sandbox Flow:** Clicking `[data-testid="btn-revive-ad"]` renders `[data-testid="ad-overlay"]` with a 3-second `[data-testid="ad-countdown"]` and unlocks `[data-testid="btn-ad-claim"]`, resuming gameplay (`PLAYING`) with brief invulnerability.
- **Live Web Adapters & AdSense Mitigation:** Supports Google AdSense H5 `adBreak()`, Playgama `pgAds` + `ads.txt` + Google Ad Manager MCM, and AppLixir (unlocked at `>= 5,000 DAU`). To pass AdSense's "low-value content" gate and Store/Stripe compliance, `index.html` and the Cloudflare Pages shell wrap the game canvas with crawlable Daily Leaderboard archives, How-to-Play mechanics, `/privacy`, `/support`, and Changelog pages.

### 4.3 IAP Catalog & Exact Stripe Fee Math (`IAPAdapter`)
To prevent Stripe's `$0.30` fixed per-transaction fee from eroding margin (a `$0.99` micro-SKU loses **`33.20%`** to Stripe), `PULSE RUSH` enforces a **`$4.99` minimum price floor** across its 4 canonical SKUs (`SkuId`), with **Apple Pay, Google Pay, and Stripe Link** enabled for 1-tap conversion:

| `SkuId` | Product | Gross Price | Base Mix | Stripe Fee ($) | Stripe Fee (%) | Net Proceeds | Status |
|---|---|---:|---:|---:|---:|---:|---|
| `ad_free_pass` | Ad-Free Pass | $4.99 | 25% | $0.4447 | 8.91% | $4.5453 | CANONICAL |
| `rival_pro_bundle` | Rival Pro Bundle | $7.99 | 25% | $0.5317 | 6.65% | $7.4583 | CANONICAL |
| `season_pass` | Season Pass | $9.99 | 35% | $0.5897 | 5.90% | $9.4003 | CANONICAL |
| `revive_tokens_15` | Revive Tokens (15x) | $4.99 | 15% | $0.4447 | 8.91% | $4.5453 | CANONICAL |
| `rejected_micro_099` | Rejected Micro-SKU Contrast | $0.99 | 0% | $0.3287 | 33.20% | $0.6613 | REJECTED |
| **Blended Base AOV** | **Canonical 25/25/35/15 Mix** | **$7.49** | **100%** | **$0.5172** | **6.91%** (`6.9053%`) | **$6.9728** | **CANONICAL** |

*Scenario SKU Mixes (reconciled in `scripts/project_economics.py`):* Conservative `$5.99` AOV (`50% / 0% / 20% / 30%`), Base `$7.49` AOV (`25% / 25% / 35% / 15%`), Upside `$7.99` AOV (`10% / 50% / 30% / 10%`).

### 4.4 Cloudflare Worker Edge Backend & Signed Entitlements (`worker/`)
Six stateless edge endpoints run on Cloudflare Workers + D1 SQLite (`wrangler.toml` with `routes = ["<your-domain>/api/*"]` so `/api/*` traffic routes to the Worker rather than Cloudflare Pages static assets):
- `GET /api/health` — Returns `{ ok: true, d1: "ok", mode }` for uptime and post-deploy verification.
- `GET /api/leaderboard` & `POST /api/leaderboard` — Reads/writes `DAILY #N` global scores in D1.
- `GET /api/duel` & `POST /api/duel` — Optional short-code/analytics persistence for `/?duel=` challenges.
- `POST /api/checkout` — Validates `SkuId` server-side, creates a Stripe Checkout Session (`apple_pay`, `google_pay`, `card`, `link`), and returns the hosted `checkout.stripe.com` URL.
- `POST /api/webhook` — Verifies `Stripe-Signature` against `STRIPE_WEBHOOK_SECRET` on `checkout.session.completed`, persists entitlement rows in D1, and returns an HMAC-SHA256 signed `EntitlementState` (`adFree`, `rivalPro`, `seasonPass`, `reviveTokens`, `unlockedSkins`, `activeSkin`, `signature`).
- `POST /api/events` — Ingests batched client telemetry events into D1/analytics.

### 4.5 Telemetry & Unit-Economics Diagnostics (`src/telemetry/`)
`TelemetryClient` records structured events (`run_start`, `run_end`, `share_click`, `duel_accept`, `ad_offer`, `ad_complete`, `checkout_start`, `iap_success`) into a local ring-buffer (for offline/Sandbox diagnostics) and posts batches to `/api/events` when `VITE_API_BASE_URL` is active.

---

## 5. Quantitative 90-Day Projections & Sensitivity Analysis

### 5.1 Model Methodology (Synchronized with `scripts/project_economics.py`)
All tables below are generated directly by `python3 scripts/project_economics.py` (zero third-party dependencies, `--verify` passing):
- **Cohort & Viral Offspring:** Daily intake `intake[0..89]` propagates `k_factor` offspring at **`55% D+1 / 30% D+2 / 15% D+3`**.
- **Retention & DAU Calibration:** Piecewise log-linear interpolation across `(D0=100%, D1, D7, D30)` extrapolated to `D89`.
  - `--mode survey2` (canonical tables below) applies explicitly documented `active_dau_mult` factors (`0.837100` Conservative, `0.794827` Base, `0.791193` Upside) representing monetizable active-session reach matching Survey 2 Section 1.4 (`$24,343` / `$1,139,732` / `$2,265,416` Gross).
  - `--mode pure` (`active_dau_mult = 1.000000` uncalibrated log-linear math) yields `~10–12%` higher Gross revenue (**$26,491** Conservative, **$1,273,370** Base with `206,186` avg DAU, **$2,529,711** Upside).
- **Revenue Equations:**
  - `ad_arpdau = (rv_ecpm / 1000) * rv_imp + (int_ecpm / 1000) * int_imp` (net of ad-network share: `$0.0190` Conservative, `$0.0351` Base, `$0.0406` Upside).
  - `ad_rev = total_dau_days * ad_arpdau`.
  - `iap_rev = total_users * iap_conv * iap_aov` (cumulative 90-day cohort payer conversion, not DAU-multiplied).

### 5.2 Three-Scenario 90-Day Forecast (`--mode survey2`)

| Metric | Conservative (Web-Only) | Base ($1M Target Path) | Upside (Viral Breakout) |
|---|---:|---:|---:|
| **Retention Calibration (`active_dau_mult`)** | `0.837100` | `0.794827` | `0.791193` |
| **Paid / Seeded Intake (90d)** | 154,980 | 1,263,375 | 234,000 |
| **Blended CPI / Seed Cost** | $0.032 | $0.22 | $0.16 |
| **Total UA Spend** | $4,959 | $277,942 | $37,440 |
| **K-Factor** | 0.45 | 0.80 | 1.02 |
| **Total Users Acquired (90d)** | 277,683 (1.79x) | 5,536,520 (4.38x) | 8,788,583 (37.56x) |
| **Average DAU** | 6,454 | 163,882 | 274,067 |
| **Peak DAU** | 7,712 | 373,337 | 790,907 |
| **Ad ARPDAU** | $0.0190 | $0.0351 | $0.0406 |
| **Blended ARPDAU (Ad + IAP)** | $0.0419 | $0.0773 | $0.0918 |
| **Ad Revenue (90d, net of ad-net cut)** | $11,036 | $517,704 | $1,001,442 |
| **IAP Conversion / Blended AOV** | 0.8% / $5.99 | 1.5% / $7.49 | 1.8% / $7.99 |
| **IAP Gross Revenue (90d)** | $13,307 | $622,028 | $1,263,974 |
| **Total Gross Revenue (90d)** | **$24,343** | **$1,139,732** | **$2,265,416** |
| **Web-Direct Net Revenue (Exact Stripe `2.9%+$0.30`)** | $23,291 | $1,096,779 | $2,181,302 |
| **Web-Direct Post-UA Margin** | +$18,331 | +$818,836 | +$2,143,862 |
| **Gross LTV / Paid CPI** | 4.91x | 4.10x | 60.51x |

*Note on Uncalibrated Pure Log-Linear Mode (`python3 scripts/project_economics.py --mode pure`):* Yields `$26,491` Gross (`$25,438` Web-Direct Net / `+$20,479` Post-UA) for Conservative, **$1,273,370** Gross (**$1,230,417** Web-Direct Net / **+$952,474** Post-UA) for Base, and **$2,529,711** Gross (**$2,445,597** Web-Direct Net / **+$2,408,157** Post-UA) for Upside.

### 5.3 Gross-to-Net Fee Reconciliation Table
To eliminate fee ambiguity between standalone Web Stripe Checkout, Week 2+ native/TMA expansion, and Survey 2's historical `4.50%` placeholder, all three fee regimes are tracked side-by-side (`Ad revenue` incurs 0% extra platform cut because eCPMs are quoted net):

| Fee Basis | Conservative Net (Post-UA) | Base IAP Fee ($) | Base Net Pre-UA | Base Post-UA Margin | Upside Net (Post-UA) |
|---|---:|---:|---:|---:|---:|
| **Web-Direct Stripe (`(0.029*AOV+0.30)/AOV`: 7.91% / 6.91% / 6.65%)** | $23,291 (+$18,331) | $42,953 | $1,096,779 | +$818,836 | $2,181,302 (+$2,143,862) |
| **Multi-Channel Blend (60% Stripe + 25% Store 15% + 15% TMA 35%: 13.75% / 13.14% / 12.99%)** | $22,514 (+$17,555) | $81,754 | $1,057,978 | +$780,035 | $2,101,190 (+$2,063,750) |
| **Survey 2 Historical 4.50% Reference** | $23,744 (+$18,785) | $27,991 | $1,111,741 | +$833,798 | $2,208,537 (+$2,171,097) |

*(Exact unrounded floats are subtracted before rounding to whole dollars; e.g., `$1,096,778.89 - $277,942.50 = +$818,836.39 -> +$818,836`.)*

### 5.4 5×3 Sensitivity Matrix (Base Intake Schedule, Gross Revenue)

| K-Factor | Total Users (90d) | Viral Mult | 0.7x Monetization | 1.0x Monetization | 1.3x Monetization |
|---:|---:|---:|---:|---:|---:|
| 0.50 | 2,444,490 | 1.93x | $354,298 | $506,140 | $657,982 |
| 0.70 | 3,898,653 | 3.09x | $563,544 | $805,063 | $1,046,582 |
| 0.80 | 5,536,520 | 4.38x | $797,812 | $1,139,732 | $1,481,652 |
| 0.90 | 9,437,902 | 7.47x | $1,349,784 | $1,928,262 | $2,506,741 |
| 1.00 | 25,859,310 | 20.47x | $3,603,066 | $5,147,237 | $6,691,408 |

**Decision Takeaway:** Crossing `$1M` within 90 days requires either `(K >= 0.80, 1.0x monetization)` or `(K = 0.70, 1.3x monetization)` or `(K >= 0.90, 0.7x monetization)`. Below `K = 0.70` at `1.0x` monetization, 90-day gross caps at `$805,063`.

### 5.5 Cohort Timing, D0–D3 Unit ROAS & Working-Capital Diagnostics (`--mode survey2`)
Generated dynamically by `scripts/project_economics.py` (`compute_timing_diagnostics` and `compute_working_capital_trough`):

| Diagnostic Metric | Computed Value | Interpretation |
|---|---:|---|
| **D60-D89 Cohort Arrival Share** | 55.61% (3,079,128 users) | Late-window arrivals (`D83-D89`: 14.98%, `D89`: 122,575) |
| **Full-Cohort 90d LTV IAP vs DAU-Weighted `[0..89]` IAP** | $622,028 vs $425,582 | $196,446 trailing into D90-D120 if IAP follows DAU-days |
| **In-Window `[0..89]` DAU-Weighted Gross Revenue** | $943,286 | vs $1,139,732 full-cohort 90d LTV Gross |
| **D0-D3 Unit Paid Cohort (`CPI=$0.22`, `K=0.80`)** | 2.2900 users / 2.7670 DAU-days | D0-D3 Ad Rev: $0.0971 (44.1% of CPI) |
| **Required D0-D3 Net IAP for `ROAS >= 1.0x`** | $0.1229 (51.3% of $0.2395) | Requires front-loaded D0-D3 IAP (`ad_free_pass` / `revive_tokens_15`) |
| **DAU-Weighted D0-D3 Unit ROAS (Flat-DAU Accrual)** | 0.779x | D0-D3 Net IAP=$0.0743; triggers blind freeze if unadjusted |
| **Web-Only Working-Capital Trough** | -$11,296 (Day 23) | Stripe 7d/5d + AdSense monthly ~25th next month |
| **Multi-Channel Working-Capital Trough** | -$25,710 (Day 45) | Adds Apple/Google 45d post-month-end + TMA 21d hold |

- **Operational Implications:**
  1. **Day-89 Boundary Truncation:** Full-cohort 90-day LTV (`$1,139,732` Gross) credits 100% of each cohort's 90-day IAP; strictly truncating IAP at Day 89 proportional to in-window DAU-days shifts realized `[0..89]` Gross to **`$943,286`** with **`$196,446`** settling in Days 90–120 (unless IAP is front-loaded in D0–D3, which pushes `[0..89]` realization back toward `$1.05M–$1.14M`).
  2. **D0–D3 ROAS Gate Calibration:** Because flat DAU-weighted accrual yields `0.779x` in D0–D3 (`$0.0971` Ad + `$0.0743` net IAP vs `$0.22` CPI), reaching `D0–D3 ROAS >= 1.0x` requires `>= 51.3%` of cohort IAP (`$0.1229` net) to convert in D0–D3 via starter `ad_free_pass` / `revive_tokens_15` offers; UA automation must track `D0–D3 Stripe IAP + D1/D3 retention` rather than blindly freezing on flat-DAU assumptions.
  3. **Working-Capital Buffer:** Payout lags (`-$11,296` Day-23 Web-Only; `-$25,710` Day-45 Multi-Channel) exceed a `$15k` seed buffer; launch requires **`$30,000–$50,000` initial working capital** (or pacing Month 2–3 peak UA behind Month-1 AdSense/Store settlements / backing with a **`$50,000–$75,000` revolving credit facility**).

---

## 6. Key Risks, Constraints & Mitigations

| Risk / Constraint | Impact | Mitigation Built into Plan |
|---|---|---|
| **AdSense H5 Allowlist / Low-Value Content Rejection** | Blocks Day-1 Web AdSense monetization | Wrap Canvas in semantic HTML landing, Daily Leaderboard, How-to-Play, `/privacy`, and `/support` pages; ship Playgama (`pgAds`) + GAM MCM + AppLixir (`>=5k DAU`) + Adsgram adapters in parallel. |
| **iOS PWA Push Notification Friction** | Limits D1/D7 organic re-engagement on iOS Safari | Use `DAILY #N` streak psychology + Week 2–3 Capacitor iOS wrapper for native APNs push. |
| **Web IAP Checkout Drop-Off** | Lowers payer conversion below `1.5%` | Enable Apple Pay, Google Pay, and Stripe Link 1-tap express checkout; price floor `$4.99` preserves `91%–94%` net proceeds; prompt starter `ad_free_pass` / `revive_tokens_15` in D0–D3. |
| **Virality (`K < 0.70`), Retention (`D1 < 35%`), or Payout-Lag Cash Trough** | Prevents `$1M` trajectory or stalls Month-2 UA at `-$25.7k` trough | Hard stop-loss tracks `D0–D3 Stripe IAP + D1/D3 retention` (`CPI <= $0.22`); fund **`$30k–$50k` initial working capital** (or pace Month 2–3 UA behind Month-1 ad settlements / `$50k–$75k` credit facility); gate Capacitor/paid scaling behind `D1 >= 35%` & `K >= 0.70`. |
| **Apple Guideline 4.2 & Google 12-Tester/14-Day Gate** | Delays native Week 2–3 launch | Include native Capacitor Haptics, offline cache, APNs, and Apple Sign-In; start Google Play Closed Test early (or use D-U-N-S Organization account). |

---

## 7. 3-Pillar Readiness Rubric Alignment & User Handoff Summary

| Acceptance Criterion (`ORIGINAL_REQUEST.md`) | How Addressed in M1 Deliverables |
|---|---|
| **R1 / Pillar 1 — Release Destination** | Exact Day-0 GitHub Pages Sandbox URL (`https://rocksfun.github.io/pulse-rush/`), Phase A Cloudflare Pages + Workers/D1 Commercial Target, and gated Week 2–3 TMA / Capacitor / Portal roadmap with verified fees, review rules, and `wrangler` commands (`docs/PLAN.md` §2, `docs/USER_HANDOFF_CHECKLIST.md`). |
| **R1 / Pillar 2 — Traction Strategy** | 5 in-product viral mechanics mapped 1:1 to `F5`/`F6`, `data-testid` & URL contracts, `55/30/15` offspring model, short-form UGC + 20–50 micro-creator playbook, and `CPI <= $0.22` / `D0–D3 ROAS >= 1.0x` stop-loss rules (`docs/PLAN.md` §3). |
| **R1 / Pillar 3 — Autonomous Monetization** | Dual-mode `sandbox` & `live` `AdAdapter` + `IAPAdapter`, 4 canonical SKUs (`$4.99–$9.99`), exact `2.9%+$0.30` Stripe fee math, Cloudflare Worker `/api/*` HMAC entitlements, and full env var fallback matrix (`docs/PLAN.md` §4). |
| **Quantitative `$1M/<3mo` Evaluation & Handoff** | Verified `scripts/project_economics.py` (`--verify` exits `0` in `survey2` and `pure` modes) matching every table cell verbatim, plus ordered human-required accounts, fees, KYC/W-9/D-U-N-S/12-tester steps in `docs/USER_HANDOFF_CHECKLIST.md`. |
