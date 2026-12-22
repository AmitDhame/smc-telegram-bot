## Active Alert Criteria (Normal SMC Mode — 2 Clean Core Strategies)
- **Coins:** Top 300 Binance USDT Coins
- **Timeframes:** `4H`, `15M`
- **Entry Mode:** `Next Bar Open (t+1)` — Zero Repaint Backtest Parity (`OPEN` signals only)
- **Order Flow Filter:** `All OF`
- **Removed:** `1H_REC_A_DISP_GO` (lossy) and `4H_MIT_B_FVG_NR` (20.4% WR) removed after 90-day Top 300 Net P&L audit

| # | TF | Pattern | Tier | Sub-Criteria | Bias | Timing | Real Net (₹100 risk, -₹10 fee) |
| :-: | :-: | :--- | :-: | :--- | :--- | :--- | :--- |
| 1 | `4H` | **Adv Order Block** | B | `0.50 MT Hold` | All Bias | All Times | 249 tr • 55.0% WR • **+₹12,272** • PF 2.00 |
| 2 | `15M` | **Order Flow** | B | `All Sub-Crit` | L9 Aligned | All Times | 785 tr • 43.4% WR • **+₹3,091** • PF 1.06 |
