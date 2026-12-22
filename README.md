## Active Alert Criteria (Normal SMC Mode — 4 Winning Combos Only)
- **Coins:** Top 300 Binance USDT Coins
- **Timeframes:** `1H`, `4H`, `1D`
- **Entry Mode:** `Next Bar Open (t+1)` — Zero Repaint Backtest Parity (`OPEN` signals only)
- **Order Flow Filter:** `All OF`

### Exact 4 Active Settings (Old settings removed)
| TF | Pattern | Tier | Sub-Criteria | Bias | Timing | Backtest Edge (300×300) |
|---|---|---|---|---|---|---|
| **1H** | `Reclaimed OB` (`reclaimed`) | **A** | `All Sub-Crit` (`all`) | `L9 Aligned` (`aligned`) | `GO Only (≥60)` (`go`) | 51.6% WR • +9.4R • PF 1.63 |
| **4H** | `Adv Order Block` (`adv_ob`) | **B** | `0.50 MT + FVG` (`mt_fvg`) | `All Bias` (`all`) | `All Times` (`all`) | 67.1% WR • +68.6R • PF 3.86 |
| **1D** | `Breaker Block` (`breaker`) | **S** | `L4 Refined` (`l4Refined`) | `All Bias` (`all`) | `GO Only (≥60)` (`go`) | 50.8% WR • +72.9R • PF 2.14 |
| **ALL** (`1H/4H/1D`) | `Reclaimed OB` (`reclaimed`) | **B** | `FVG/BPR/VI` (`fvgOverlap`) | `All Bias` (`all`) | `GO Only (≥60)` (`go`) | 60.0% WR • +35.4R • PF 3.22 |
