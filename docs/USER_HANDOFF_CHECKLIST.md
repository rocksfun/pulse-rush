# PULSE RUSH — User Handoff & Live Commercial Activation Checklist

This runbook documents the **live autonomous Day-0 Sandbox baseline** deployed on GitHub Pages (`https://rocksfun.github.io/pulse-rush/`, repository `https://github.com/rocksfun/pulse-rush`, via `.github/workflows/deploy.yml`) and every account, fee, identity/tax verification (KYC/W-9/D-U-N-S), DNS/routing/webhook configuration, environment secret, and CLI command required from the user to activate live commercial revenue.

---

## 0. Live Autonomous Day-0 Baseline (Deployed on GitHub Pages)

> **Live Deployment Status:** `https://rocksfun.github.io/pulse-rush/` is deployed via GitHub Actions (`.github/workflows/deploy.yml`, `build_and_test` -> `deploy`, built with `VITE_BASE_PATH=/pulse-rush/`, `VITE_MONETIZATION_MODE=sandbox`, `VITE_API_BASE_URL=''`) from `https://github.com/rocksfun/pulse-rush` and returns **`HTTP 200 OK`**.

- **Live Autonomous Day-0 Baseline (GitHub Pages — Sandbox Mode):**
  - **Live URL:** `https://rocksfun.github.io/pulse-rush/` (`HTTP 200 OK`)
  - **Repository:** `https://github.com/rocksfun/pulse-rush`
  - **Deployment Workflow:** `.github/workflows/deploy.yml` (under GitHub account `rocksfun`)
  - **Mode:** **Sandbox Mode** (`?monetization=sandbox`, automatically enabled whenever live Stripe/Ad keys are unset).
  - **What Works End-to-End Autonomously Today:** Complete `9:16` arcade gameplay, `DAILY #N` UTC seed (`/?mode=daily`), async Rival Ghost duels (`/?duel=<base64url_payload>`), Wordle emoji & PNG share cards, 3-second interactive Sandbox Rewarded/Interstitial Ad overlay, Sandbox Stripe Checkout modal, local signed entitlements (`localStorage`), and full offline PWA support (`manifest.json`, `sw.js`, `privacy.html`, `support.html`).
- **Why User Action Is Required for Live Commercial Revenue:**
  - GitHub Pages prohibits commercial e-commerce per its Terms of Service; live commercial hosting requires a **Cloudflare** account + custom domain.
  - **Stripe**, **Google AdSense / Playgama / AppLixir**, **Telegram TON / Fragment**, **Apple App Store**, **Google Play Store**, and **Discovery Portals (itch.io / CrazyGames / Poki)** legally require human identity verification (KYC), tax forms (`W-9` / `W-8BEN` / Tipalti), bank routing details, and store fees (`$99/yr` Apple, `$25` Google Play).

### Day-0 Verification
- [x] Verify the deployed GitHub Pages site returns HTTP `200` across all canonical entry modes and PWA/compliance routes (`manifest.json`, `sw.js`, `privacy.html`, `support.html`):
  ```bash
  for path in "" "?mode=daily" "?monetization=sandbox" "manifest.json" "sw.js" "privacy.html" "support.html"; do
    echo -n "/${path} -> "
    curl -sS -o /dev/null -w "HTTP %{http_code}\n" "https://rocksfun.github.io/pulse-rush/${path}"
  done
  # Live mobile-viewport E2E suite (390x844, 103 tests):
  BASE_URL=https://rocksfun.github.io/pulse-rush/ npx playwright test -c tests/e2e/playwright.e2e.config.ts
  ```

---

## Phase A: Commercial Edge Hosting & Custom Domain (Cloudflare Pages + Workers + D1)

- **Accounts & Fees Required:**
  - Custom domain (e.g., `pulserush.gg` via Cloudflare Registrar or Namecheap): **`~$10–$15 / year`**.
  - **Cloudflare Account** (`https://dash.cloudflare.com`): **`$0 / month` Free Commercial Tier** (commercial use explicitly permitted; unlimited static bandwidth/requests; `100,000` Workers requests/day; D1 SQLite database).

- [ ] **A1.** Register custom domain (`<your-domain>`) and point nameservers to Cloudflare DNS (`SSL/TLS` mode set to **Full (strict)**).
- [ ] **A2.** Authenticate Wrangler CLI locally:
  ```bash
  npx wrangler login
  npx wrangler whoami
  ```
- [ ] **A3.** Create the Cloudflare D1 SQLite database and record the returned `database_id` into `wrangler.toml`:
  ```bash
  npx wrangler d1 create pulse-rush-db
  # Copy database_id into wrangler.toml [[d1_databases]] binding = "DB"
  npx wrangler d1 execute pulse-rush-db --remote --file=worker/schema.sql
  ```
- [ ] **A4.** Create the Cloudflare Pages project (`pulse-rush`), bind `<your-domain>` (`DNS CNAME` auto-configured), and set **Production Build Environment Variables** in Cloudflare Pages Dashboard:
  - `VITE_BASE_PATH=/`
  - `VITE_API_BASE_URL=https://<your-domain>`
- [ ] **A4b. Bind Cloudflare Worker `/api/*` Route:** Configure `routes = ["<your-domain>/api/*"]` in `wrangler.toml` (or Cloudflare Dashboard -> *Workers & Pages* -> *pulse-rush-worker* -> *Settings* -> *Triggers / Workers Routes*) so all `/api/*` requests route to the Worker instead of Cloudflare Pages static hosting.
- [ ] **A4c. Verify Compliance & Legal Pages:** Confirm the deployed Cloudflare Pages bundle serves `https://<your-domain>/privacy` (Privacy Policy), `https://<your-domain>/support` (Support page), and the semantic HTML landing / Daily Leaderboard / How-to-Play / Changelog shell required for AdSense H5, Stripe, Apple App Store, and Google Play compliance.
- [ ] **A5.** Update `MONETIZATION_MODE = "live"` in `wrangler.toml` (or Worker vars; `wrangler.toml` defaults to `"sandbox"`) when activating live commercial production, then deploy the Cloudflare Worker API (`worker/`) and Pages static bundle:
  ```bash
  npx wrangler deploy
  VITE_BASE_PATH=/ VITE_API_BASE_URL=https://<your-domain> npm run build
  npx wrangler pages deploy dist --project-name=pulse-rush
  ```
- [ ] **A6.** Verify live edge API + D1 connectivity:
  ```bash
  curl -sS https://<your-domain>/api/health
  # Expected: {"ok":true,"d1":"ok","mode":"..."}
  ```

---

## Phase B: Live Autonomous IAP (Stripe Checkout + Webhook + KYC)

- **Accounts, KYC & Fees Required:**
  - **Stripe Account** (`https://dashboard.stripe.com/register`).
  - **KYC / Tax / Banking:** Legal Name (or Business Entity), **SSN or EIN**, Government-issued Photo ID, Business/Personal Checking Account + Routing Number.
  - **Processing Fees:** **`2.9% + $0.30`** per US domestic transaction (`5.90%–8.91%` across our `$4.99–$9.99` catalog; `6.91%` at `$7.49` blended AOV; `+1.5%` international cards, `+1.0%` FX).

- [ ] **B1.** Complete Stripe identity verification (KYC/KYB) and bank payout onboarding in the Stripe Dashboard (`Settings -> Business details & Bank accounts`).
- [ ] **B2.** Enable Express Payment Methods in Stripe (`Settings -> Payment methods`):
  - **Apple Pay:** Register `<your-domain>` under *Payment Method Domains* and verify `https://<your-domain>/.well-known/apple-developer-merchantid-domain-association` is served from `public/.well-known/`.
  - **Google Pay** and **Stripe Link** (1-tap express checkout).
- [ ] **B3.** Confirm or create the **4 Canonical SKUs** in Stripe Products (matching `SkuId` in `src/contracts/types.ts` and `worker/`):
  - `ad_free_pass` — **`$4.99`** (One-time; unlocks permanent `adFree`)
  - `rival_pro_bundle` — **`$7.99`** (One-time; unlocks `adFree`, `rivalPro`, custom ghost trails)
  - `season_pass` — **`$9.99`** (Seasonal pass; unlocks `adFree`, `seasonPass`, seasonal skins)
  - `revive_tokens_15` — **`$4.99`** (Consumable; credits `+15` `reviveTokens`)
- [ ] **B4.** Create a Stripe **Webhook Endpoint** (`Developers -> Webhooks -> Add endpoint`):
  - **Endpoint URL:** `https://<your-domain>/api/webhook`
  - **Events to listen for:** `checkout.session.completed`
  - Copy the signing secret (`whsec_...`).
- [ ] **B5.** Configure **Worker Secrets** via `wrangler secret put`:
  ```bash
  npx wrangler secret put STRIPE_SECRET_KEY          # sk_live_...
  npx wrangler secret put STRIPE_WEBHOOK_SECRET      # whsec_...
  npx wrangler secret put ENTITLEMENT_HMAC_SECRET    # generate with: openssl rand -hex 32
  npx wrangler secret put ALLOWED_ORIGIN             # https://<your-domain>
  ```
- [ ] **B6.** Configure **Cloudflare Pages Production Env Vars** and redeploy frontend:
  - `VITE_STRIPE_PUBLISHABLE_KEY=pk_live_...`
  - `VITE_MONETIZATION_MODE=live`
  ```bash
  VITE_BASE_PATH=/ VITE_API_BASE_URL=https://<your-domain> VITE_STRIPE_PUBLISHABLE_KEY=pk_live_... VITE_MONETIZATION_MODE=live npm run build
  npx wrangler pages deploy dist --project-name=pulse-rush
  ```
- [ ] **B7.** Verify Checkout Session creation and Webhook signature handling:
  ```bash
  # Test mode verification with Stripe CLI first:
  stripe listen --forward-to https://<your-domain>/api/webhook
  # Live/staging checkout session test:
  curl -sS -X POST https://<your-domain>/api/checkout \
    -H 'Content-Type: application/json' \
    -d '{"skuId":"ad_free_pass","clientId":"smoke-test-user"}'
  # Expected: JSON containing valid https://checkout.stripe.com/... URL
  ```

---

## Phase C: Live Web H5 Ads (AdSense H5 / Playgama + GAM MCM / AppLixir)

- **Accounts, Tax & Eligibility Gates:**
  - **Tax Forms:** **W-9** (US) or **W-8BEN / W-8BEN-E** (non-US) + Government ID.
  - **Option C1 — Google AdSense H5 Games Ads (`adBreak()`):**
    - Add `<your-domain>` in Google AdSense; ensure HTML landing, Daily Leaderboard, How-to-Play, and Privacy pages wrap the game canvas to avoid *"low-value content"* rejection.
    - Request manual **H5 Games Ads (Beta) allowlisting** for `ca-pub-...`.
    - Complete physical address verification (**PIN mailed at `$10` balance**); payouts release at **`$100` threshold** (monthly ~21st–26th).
  - **Option C2 — Playgama / AdinPlay + Google Ad Manager MCM:**
    - Accept the GAM MCM partner invite and place authorized seller lines in `public/ads.txt` so `https://<your-domain>/ads.txt` resolves with `200 OK`.
  - **Option C3 — AppLixir (High-Fill Rewarded Video):**
    - Apply for publisher onboarding once live Web traffic reaches **`>= 5,000 DAU`**.

- [ ] **C1.** Set Frontend & Worker Ad Env Vars / Secrets:
  - Cloudflare Pages Env Vars:
    - `VITE_AD_CLIENT_ID` (`ca-pub-...` or Playgama/AppLixir publisher ID)
    - `VITE_AD_PROVIDER` (`adsense_h5` | `playgama` | `applixir`)
    - `VITE_APPLIXIR_ZONE_ID` (if using AppLixir)
  - Worker / Config Env Vars (`wrangler.toml` or `wrangler secret put`):
    - `ADSENSE_CLIENT_ID`
    - `APPLIXIR_ZONE_ID`
- [ ] **C2.** Verify `ads.txt` and live ad script tag:
  ```bash
  curl -sS https://<your-domain>/ads.txt
  # Confirm publisher ID matches VITE_AD_CLIENT_ID and browser DevTools loads ad script without CSP blocks.
  ```

---

## Phase D: Optional Week 2+ Multi-Channel Expansion (Gated on Web `D1 >= 35%` & `K >= 0.70`)

### D1. Telegram Mini App (`@BotFather` + Stars + TON/Fragment + Adsgram)
- **Accounts & Payout Rules:**
  - Telegram account -> **`@BotFather`** (`/newbot` and `/newapp` pointing to `https://<your-domain>`).
  - **TON Wallet** (Tonkeeper / MyTonWallet via TON Connect) + **Fragment** (`https://fragment.com`) KYC for Stars withdrawals.
  - **Telegram Stars (`XTR`):** All in-app digital goods inside Telegram must use Stars (`~$0.013/Star` developer payout after ~35% store/platform spread; **1,000-Star minimum** + **21-day hold** paid in TON/GRAM).
  - **Adsgram (`https://adsgram.ai`):** Publisher account for rewarded video; pays in **USDT on TON (`$10` min, monthly 1st–5th)**.
- [ ] **D1.1.** Create bot & Mini App via `@BotFather` and bind `https://<your-domain>`.
- [ ] **D1.2.** Set Worker & Frontend secrets:
  ```bash
  npx wrangler secret put TELEGRAM_BOT_TOKEN
  # Set TELEGRAM_PAYMENT_PROVIDER_TOKEN="" (empty string required for XTR Stars)
  npx wrangler secret put ADSGRAM_BLOCK_ID
  ```
  Set `VITE_ADSGRAM_BLOCK_ID` in Cloudflare Pages if client-initialized.

### D2. Apple App Store (Capacitor iOS Wrapper)
- **Accounts, Fees & Review Rules:**
  - **Apple Developer Program (`$99 / year`)** + Apple ID with 2FA + Gov ID (+ **D-U-N-S number** if enrolling as an Organization).
  - Complete **Paid Apps Agreement**, **W-9 / W-8BEN**, matching bank account, and enroll in **App Store Small Business Program (`15%` fee `<$1M/yr`)**.
  - **AdMob / AppLovin MAX** account (`$100` payout threshold) for `$20–$50` US Rewarded Video eCPM.
  - **Guideline 4.2 Compliance:** Bundle native Capacitor Haptics, offline asset cache, APNs push notifications, and Sign in with Apple; expect ~24–48h review and ~33–45 day post-fiscal-month payout lag.
- [ ] **D2.1.** In **Apple Developer Portal** (`Certificates, Identifiers & Profiles`):
  - Register the **App ID / Bundle ID** (e.g., `com.pulserush.game`) with **Push Notifications** and **Sign in with Apple** capabilities enabled, plus a **Service ID** (for web/API Sign in with Apple verification) if used.
  - Generate an **APNs Auth Key (`.p8`)** under *Keys* (enable Apple Push Notifications service), record the Key ID & Team ID, and upload the `.p8` key to your push service / App Store Connect config for Guideline 4.2 compliance.
  - Generate an **Apple Distribution** codesigning identity in Xcode (currently `security find-identity -v -p codesigning` reports `0` local identities).
- [ ] **D2.2.** Build and archive the Capacitor iOS wrapper:
  ```bash
  npm install @capacitor/core @capacitor/cli @capacitor/ios
  npx cap add ios
  VITE_BASE_PATH=/ npm run build && npx cap sync ios
  npx cap open ios   # Archive & upload to App Store Connect via Xcode
  ```

### D3. Google Play Store (Capacitor Android Wrapper)
- **Accounts, Fees & Review Rules:**
  - **Google Play Console (`$25` one-time fee, non-prepaid card)** + Gov ID + physical Android device QR KYC.
  - Enroll in **15% Service Fee Account Group** (first `$1M/yr`), complete **W-9 / W-8BEN** + bank account, and link AdMob / AppLovin MAX.
  - **Closed Testing Gate:** Personal accounts created on/after Nov 13, 2023 **must run a Closed Test with at least 12 opted-in testers for 14 consecutive days** before Production Access review (Organization accounts with a verified **D-U-N-S number** are exempt).
- [ ] **D3.1.** Install **Java JDK 17** and **Android Studio / Android SDK** (`ANDROID_HOME` configured).
- [ ] **D3.2.** Create an Android release upload keystore, configure `android/keystore.properties` (`signingConfigs.release`), and enroll in **Play App Signing** in Google Play Console before building:
  ```bash
  keytool -genkeypair -v -keystore pulse-rush-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias pulse-rush-upload
  # Configure storeFile/storePassword/keyAlias/keyPassword in android/keystore.properties (gitignored)
  ```
- [ ] **D3.3.** Build the signed release `.aab` bundle:
  ```bash
  npm install @capacitor/android
  npx cap add android
  VITE_BASE_PATH=/ npm run build && npx cap sync android
  ./android/gradlew bundleRelease
  ```

### D4. Optional Week 3+ HTML5 Discovery Portals (`itch.io` / `CrazyGames` / `Poki`)
- [ ] **D4.1. itch.io:** Create an `itch.io` seller account (`https://itch.io/register`), configure **10% default open rev-share**, connect Stripe/PayPal under *Account -> Seller -> Payouts*, and upload the Web ZIP (`index.html` at root).
- [ ] **D4.2. CrazyGames:** Register in the **CrazyGames Developer Portal** (`https://developer.crazygames.com`), build a **CrazyGames-SDK-only variant** (with all 3rd-party ad tags and external Stripe/IAP links removed), submit for the **7–21 day Basic Launch** (`ads off` test -> full release), and complete **Tipalti** tax/KYC/bank onboarding (`€100` minimum payout, **NET 60**).
- [ ] **D4.3. Poki:** Submit via **Poki for Developers** (`https://developers.poki.com`, invite-only curated review), package a **Poki-SDK build strictly `< 8 MB` with zero external network requests** (no 3rd-party analytics/ads/Stripe), complete the **2–3 week soft launch**, and set up **Wire / PayPal** billing (`100%` direct / `50%` Poki-sourced traffic split).

---

## Phase E: Optional Paid UA Scaling Accounts (TikTok / Meta)

- **Accounts & Capital:** **TikTok Ads Manager** (Spark Ads) + **Meta Business Manager** + business credit card (**`$30,000–$50,000` initial working capital** to absorb the `-$11,296` Day-23 Web-Only or `-$25,710` Day-45 Multi-Channel payout-lag trough, or pace Month 2–3 peak UA behind Month-1 ad settlements / `$50k–$75k` credit facility).
- [ ] **E1.** Configure attribution pixels in Cloudflare Pages Env Vars:
  - `VITE_TELEMETRY_PIXEL_TIKTOK`
  - `VITE_TELEMETRY_PIXEL_META`
- [ ] **E2.** Enforce automated stop-loss guardrails: pause any creative exceeding **`CPI > $0.22`** or **`share_click < 4%`** after `>= 500` clicks, and track **`D0–D3 Stripe IAP + D1/D3 retention`** (`D1 >= 30%`, front-loaded `D0–D3 ROAS >= 1.0x`).

---

## Master Environment Variable & Secret Reference Table

| Variable / Secret | Location | Example / Format | Sandbox Default (Unset) | Required Phase |
|---|---|---|---|---|
| `VITE_BASE_PATH` | CF Pages / GH Actions | `/pulse-rush/` or `/` | `./` (`vite.config.ts`; `/pulse-rush/` in `.github/workflows/deploy.yml`, `/` in Phase A CF Pages) | Day 0 / Phase A |
| `VITE_API_BASE_URL` | CF Pages Build Env | `https://<your-domain>` | `""` (local only) | Phase A |
| `VITE_MONETIZATION_MODE` | CF Pages Build Env | `live` or `sandbox` | `sandbox` | Phase A/B |
| `VITE_STRIPE_PUBLISHABLE_KEY` | CF Pages Build Env | `pk_live_...` | Triggers Sandbox IAP | Phase B |
| `VITE_AD_CLIENT_ID` | CF Pages Build Env | `ca-pub-...` / partner ID | Triggers Sandbox Ads | Phase C |
| `VITE_AD_PROVIDER` | CF Pages Build Env | `adsense_h5` \| `playgama` \| `applixir` | `sandbox` | Phase C |
| `VITE_APPLIXIR_ZONE_ID` | CF Pages Build Env | Numeric zone ID | Unused | Phase C (`>=5k DAU`) |
| `VITE_ADSGRAM_BLOCK_ID` | CF Pages Build Env | Block ID string | Unused | Phase D1 (TMA) |
| `VITE_TELEMETRY_PIXEL_TIKTOK` | CF Pages Build Env | Pixel ID | Disabled | Phase E |
| `VITE_TELEMETRY_PIXEL_META` | CF Pages Build Env | Pixel ID | Disabled | Phase E |
| `STRIPE_SECRET_KEY` | Worker Secret (`wrangler`) | `sk_live_...` | Unused | Phase B |
| `STRIPE_WEBHOOK_SECRET` | Worker Secret (`wrangler`) | `whsec_...` | Unused | Phase B |
| `ENTITLEMENT_HMAC_SECRET` | Worker Secret (`wrangler`) | `64-char hex` (`openssl rand -hex 32`) | Local ephemeral key | Phase A/B |
| `ALLOWED_ORIGIN` | Worker Secret (`wrangler`) | `https://<your-domain>` | `*` in dev | Phase A |
| `ADSENSE_CLIENT_ID` | Worker / Config | `ca-pub-...` | Unused | Phase C |
| `APPLIXIR_ZONE_ID` | Worker / Config | Numeric zone ID | Unused | Phase C |
| `ADSGRAM_BLOCK_ID` | Worker Secret (`wrangler`) | Block ID string | Unused | Phase D1 |
| `TELEGRAM_BOT_TOKEN` | Worker Secret (`wrangler`) | `123456:ABC...` | Unused | Phase D1 |
| `TELEGRAM_PAYMENT_PROVIDER_TOKEN` | Worker Secret (`wrangler`) | `""` (empty for `XTR`) | Unused | Phase D1 |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions Secret | CF API Token (Pages/Workers/D1) | Unused (GH Pages only) | Phase A (CI/CD) |
| `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions Secret | `32-char hex` | Unused | Phase A (CI/CD) |
| `CLOUDFLARE_D1_DATABASE_ID` | `wrangler.toml` / GH Secret | UUID from `wrangler d1 create` | Unused | Phase A |
| `BASE_URL` | Smoke-Test CLI | `https://<your-domain>` | Local / GH Pages preview URL | Post-Activation E2E |

---

## End-to-End Post-Activation Verification Commands

Run these commands after completing Phases A–C to confirm live commercial operation:

```bash
# 1. Verify Edge Health & D1 SQLite Connection
curl -fsS https://<your-domain>/api/health

# 2. Verify ads.txt & Apple Pay Domain Association
curl -fsS https://<your-domain>/ads.txt | head -n 5
curl -fsS https://<your-domain>/.well-known/apple-developer-merchantid-domain-association | head -c 120

# 3. Verify Live Stripe Checkout Session Creation
curl -fsS -X POST https://<your-domain>/api/checkout \
  -H 'Content-Type: application/json' \
  -d '{"skuId":"ad_free_pass","clientId":"post-activation-check"}'

# 4. Verify Live Worker Logs & D1 Entitlement Table
npx wrangler d1 execute pulse-rush-db --remote --command "SELECT count(*) AS entitlement_rows FROM entitlements;"
npx wrangler tail

# 5. Run Live Browser E2E Suite
BASE_URL=https://<your-domain> npx playwright test -c tests/e2e/playwright.e2e.config.ts
```
