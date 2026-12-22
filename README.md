## Active Alert Criteria (Normal SMC Mode — 3 Winning Combos • 4H & 1D Only)
- **Coins:** Top 300 Binance USDT Coins
- **Timeframes:** `4H`, `1D` (**`1H` removed** after 6-month net P&L audit with ₹10 fee/slippage per ₹100 risk)
- **Entry Mode:** `Next Bar Open (t+1)` — Zero Repaint Backtest Parity (`OPEN` signals only)
- **Order Flow Filter:** `All OF`

### Exact 3 Active Settings (`1H_RECLAIMED_A` & `1H` removed)
| TF | Pattern | Tier | Sub-Criteria | Bias | Timing | 6-Mo Net Edge (₹100 risk, -₹10 fee) |
|---|---|---|---|---|---|---|
| **4H** | `Adv Order Block` (`adv_ob`) | **B** | `0.50 MT + FVG` (`mt_fvg`) | `All Bias` (`all`) | `All Times` (`all`) | 232 tr • 49.6% WR • **+₹7,913** • PF 1.61 |
| **1D** | `Breaker Block` (`breaker`) | **S** | `L4 Refined` (`l4Refined`) | `All Bias` (`all`) | `GO Only (≥60)` (`go`) | 378 tr • 50.0% WR • **+₹12,789** • PF 1.62 |
| **4H+1D** | `Reclaimed OB` (`reclaimed`) | **B** | `FVG/BPR/VI` (`fvgOverlap`) | `All Bias` (`all`) | `GO Only (≥60)` (`go`) | 108 tr • 32.4% WR • **+₹4,353** • PF 1.56 |
