# SMC + Order Flow + Guardeer Kairi — 24×7 Telegram Signal Bot (GitHub Actions)

Ye folder aapke `smc_orderflow.html` ke exact logic se **Top 300 Binance USDT coins** par 24×7 cloud scan chalata hai aur **app/PC band hone par bhi Telegram alerts** bhejta hai.

## Active Alert Criteria
- **Normal Mode (`1H`, `4H`, `1D`)**: `Adv Order Block` + `Tier B Only (3/6)` + `0.50 Mean Threshold (MT)` + `L9 Actual Bias Aligned` + `Confirmed t+1` (Zero Repaint)
- **Order Flow Mode (`1H`)**: `FORMULA AAD` + `A++` + `POC Clear` + `1H Aligned` + `No Falling Knives` (`RR 1:1.10`)
- **Guardeer Kairi Mode (`15m`)**: `All Setups` (`Conquer`, `Unicorn`, `Fractal`, `Weak OB Hunt`) + `Proper Base` + `1H Aligned` + `Skip Weak OB` + `Block Sideways` (`RR 1:1.50`)
- **Timing Gate**: `All Market Times` (har matching signal bhejega, aur message mein `🟢 GO / 🟡 WARN / 🛑 AVOID` tag dikhayega)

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

4. **Is Folder Ki Saari Files Upload Karein**
   - Repo mein **Add file → Upload files** par click karke `smc_orderflow.html`, `scanner_core.js`, `bot_scanner.mjs`, `package.json`, `README.md` aur `.github/workflows/telegram-alerts.yml` upload karein.
   - *(Tip: Agar GitHub web upload `.github` hidden folder skip kare, to GitHub par **Actions → set up a workflow yourself** click karke file ka path `.github/workflows/telegram-alerts.yml` rakhein aur `telegram-alerts.yml` ka code paste kar dein.)*

5. **Test Run Karein**
   - Repo ke **Actions** tab mein jayein → **SMC 3-Mode Telegram Signal Alerts** select karein → **Run workflow** click karein.
   - ~40–60 second mein aapke Telegram par signals (ya status confirmation) aa jayega. Uske baad har 5 minute mein automatic chalta rahega!
