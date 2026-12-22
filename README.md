## Active Alert Criteria (Normal SMC Mode — 4 Clean Core Strategies)
- **Coins:** Top 300 Binance USDT Coins
- **Timeframes:** `4H`, `15M`, `1H`
- **Entry Mode:** `Next Bar Open (t+1)` — Zero Repaint Backtest Parity (`OPEN` signals only)
- **Order Flow Filter:** `All OF`
- **Deduplicated:** Collapsed from 25 overlapping combos into 4 distinct core strategies

| # | TF | Pattern | Tier | Sub-Criteria | Bias | Timing | Real Net (₹100 risk, -₹10 fee) |
| :-: | :-: | :--- | :-: | :--- | :--- | :--- | :--- |
| 1 | `4H` | **Adv Order Block** | B | `0.50 MT Hold` | All Bias | All Times | 54 tr • 75.9% WR • **+₹5,160** • PF 4.61 |
| 2 | `15M` | **Order Flow** | B | `All Sub-Crit` | L9 Aligned | All Times | 28 tr • 71.4% WR • **+₹2,464** • PF 3.80 |
| 3 | `1H` | **Reclaimed OB** | A | `Wick/3C/Disp` | L9 Aligned | GO Only (≥60) | 14 tr • 50.0% WR • **+₹1,287** • PF 2.67 |
| 4 | `4H` | **Mitigation Block** | B | `FVG/BPR/VI` | L9 Aligned | No Red (<45) | 10 tr • 30.0% WR • **+₹1,072** • PF 2.39 |
