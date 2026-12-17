# SMC Normal Mode — 24×7 Telegram Signal Bot (GitHub Actions)

Ye folder aapke `smc_orderflow.html` ke exact Normal SMC Mode logic se **Top 300 Binance USDT coins** par 24×7 cloud scan chalata hai aur **app/PC band hone par bhi Telegram alerts** bhejta hai.

## Active Alert Criteria (Normal SMC Mode Only)
- **Coins:** Top 300 Binance USDT Coins
- **Timeframe:** `4H`
- **Entry Mode:** `Next Bar Open (t+1)` — Zero Repaint Backtest Parity (`OPEN` signals only)
- **Category:** `Adv Order Block` (`adv_ob`)
- **Tier:** `Tier B Only (3/6 Criteria Matched)`
- **Sub-Criteria:** `All Block Variants`
- **Order Flow:** `All Setups`
- **Bias:** `All Signals (L11 + L9 + Counter)`
- **Timing Gate:** `All Regimes` (har matching signal bhejega, aur message mein `🟢 GO / 🟡 WARN / 🛑 AVOID` tag dikhayega)

---

## Setup Kaise Karein (Easy 5 Steps)

1. **Telegram Bot Token & Chat ID Le Lein**
   - Telegram par `@BotFather` open karein → `/newbot` bhejein → Token copy karein.
   - Apne naye bot par jaakar **Start** dabana mat bhulein.
   - `@userinfobot` open karke `/start` bhejein → apna **Chat ID** copy karein.

2. **GitHub Par New Repository Banayein**
   - [github.com](https://github.com) par `New repository` banayein (e.g. `smc-telegram-bot`).
   - **Public** rakhein to GitHub Actions minutes unlimited free milte hain (Secrets secure rehte hain).

3. **GitHub Secrets Add Karein**
   - Repo mein **Settings → Secrets and variables → Actions → New repository secret** mein yeh 2 secrets add karein:
     - `TELEGRAM_BOT_TOKEN` = *(BotFather token)*
     - `TELEGRAM_CHAT_ID` = *(userinfobot numeric ID)*

4. **Repository Files Upload / Update Karein**
   - `smc_orderflow.html` *(apni latest `text.txt` ka HTML code)*
   - `scanner_core.js`
   - `bot_scanner.mjs`
   - `package.json`
   - `README.md`
   - `.github/workflows/main.yml`

5. **Test Run Karein**
   - Repo ke **Actions** tab mein jayein → **SMC Normal Mode Telegram Signal Alerts** select karein → **Run workflow** click karein.
   - ~20–40 second mein aapke Telegram par signals (ya status confirmation) aa jayega. Uske baad har 5 minute mein automatic chalta rahega!