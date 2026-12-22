/**
 * Browser-side 300-coin Normal SMC Mode scanner executed inside smc_orderflow.html.
 * Uses the exact same detectors, scoring, and causal backtest engine (Next Bar Open t+1) as the web app.
 *
 * ACTIVE SIGNAL COMBOS ONLY (4 Timeframe-Wise #1 Winners — old settings removed):
 *   1. 1H  | Reclaimed OB    | Tier A | All Sub-Crit  | L9 Aligned | GO Only (≥60) | 51.6% WR • +9.4R  • PF 1.63
 *   2. 4H  | Adv Order Block | Tier B | 0.50 MT + FVG | All Bias   | All Times     | 67.1% WR • +68.6R • PF 3.86
 *   3. 1D  | Breaker Block   | Tier S | L4 Refined    | All Bias   | GO Only (≥60) | 50.8% WR • +72.9R • PF 2.14
 *   4. ALL | Reclaimed OB    | Tier B | FVG/BPR/VI    | All Bias   | GO Only (≥60) | 60.0% WR • +35.4R • PF 3.22
 */
const DEFAULT_WINNING_COMBOS = [
  {
    id: '1H_RECLAIMED_A',
    label: '1H Winner • Reclaimed OB • Tier A',
    tfs: ['1h'],
    cat: 'reclaimed',
    tier: 'A',
    subCrit: 'all',
    subCritLabel: 'All Sub-Crit',
    ofFilter: 'all',
    biasFilter: 'aligned',
    biasLabel: 'L9 Aligned',
    timingFilter: 'go',
    timingLabel: 'GO Only (≥60)',
    stats: '51.6% WR • +9.4R • PF 1.63'
  },
  {
    id: '4H_ADV_OB_B',
    label: '4H Winner • Adv Order Block • Tier B',
    tfs: ['4h'],
    cat: 'adv_ob',
    tier: 'B',
    subCrit: 'mt_fvg',
    subCritLabel: '0.50 MT + FVG',
    ofFilter: 'all',
    biasFilter: 'all',
    biasLabel: 'All Bias',
    timingFilter: 'all',
    timingLabel: 'All Times',
    stats: '67.1% WR • +68.6R • PF 3.86'
  },
  {
    id: '1D_BREAKER_S',
    label: '1D Winner • Breaker Block • Tier S',
    tfs: ['1d'],
    cat: 'breaker',
    tier: 'S',
    subCrit: 'l4Refined',
    subCritLabel: 'L4 Refined',
    ofFilter: 'all',
    biasFilter: 'all',
    biasLabel: 'All Bias',
    timingFilter: 'go',
    timingLabel: 'GO Only (≥60)',
    stats: '50.8% WR • +72.9R • PF 2.14'
  },
  {
    id: 'ALL_RECLAIMED_B',
    label: 'ALL Winner • Reclaimed OB • Tier B',
    tfs: ['1h', '4h', '1d'],
    cat: 'reclaimed',
    tier: 'B',
    subCrit: 'fvgOverlap',
    subCritLabel: 'FVG/BPR/VI',
    ofFilter: 'all',
    biasFilter: 'all',
    biasLabel: 'All Bias',
    timingFilter: 'go',
    timingLabel: 'GO Only (≥60)',
    stats: '60.0% WR • +35.4R • PF 3.22'
  }
];

function matchesComboBias(tr, biasFilter) {
  if (!biasFilter || biasFilter === 'all') return true;
  if (biasFilter === 'l11') return !!(tr.l11Aligned && tr.biasAligned);
  if (biasFilter === 'aligned') return !!tr.biasAligned;
  if (biasFilter === 'counter') return !(tr.biasAligned && tr.l11Aligned);
  return true;
}

function matchesComboTiming(timingFilter, tgOrVerdict) {
  if (!timingFilter || timingFilter === 'all') return true;
  const verdict = typeof tgOrVerdict === 'string'
    ? tgOrVerdict
    : (tgOrVerdict && tgOrVerdict.verdict ? tgOrVerdict.verdict : '');
  if (!verdict) return false;
  if (timingFilter === 'go') return verdict === 'GO';
  if (timingFilter === 'no_red') return verdict !== 'NO_TRADE';
  return true;
}

window.__runSmcTelegramScan = async function runSmcTelegramScan(cfg = {}) {
  const coinLimit = Math.max(5, Math.min(300, Number(cfg.coinLimit) || 300));
  const combos = Array.isArray(cfg.combos) && cfg.combos.length ? cfg.combos : DEFAULT_WINNING_COMBOS;
  const scanTfs = Array.from(new Set(combos.flatMap(c => (Array.isArray(c.tfs) ? c.tfs : []))));
  const maxBarsAgo = cfg.maxBarsAgo !== undefined ? Number(cfg.maxBarsAgo) : 1;
  const concurrency = Math.max(1, Math.min(10, Number(cfg.concurrency) || 6));

  const ac = new AbortController();
  const signal = ac.signal;
  const startedAt = Date.now();

  if (typeof marketTimingState !== 'undefined' && marketTimingState.normal) {
    marketTimingState.normal.filter = 'all';
  }

  const coins = await loadTopCoins(coinLimit, signal);

  // Preload BTCUSDT timing anchors for all active timeframes (1H, 4H, 1D)
  const btcPacks = {};
  const anchorTfs = new Set(scanTfs.map(tf => getTimingBtcAnchorTf('normal', tf)));
  for (const bTf of anchorTfs) {
    btcPacks[bTf] = await ensureTimingBtcPack(bTf, 260, null, null, signal);
  }

  const signals = [];
  const byCombo = {};
  const byCategory = {};
  for (const combo of combos) {
    byCombo[combo.id] = 0;
    byCategory[combo.cat] = 0;
  }

  const stats = {
    coinsRequested: coinLimit,
    coinsLoaded: coins.length,
    coinsScanned: 0,
    fetchErrors: 0,
    normalCount: 0,
    scanTfs,
    byCombo,
    byCategory
  };

  const tfLimits = { '15m': 120, '1h': 120, '4h': 100, '1d': 100, '1w': 100 };

  await runPool(coins, concurrency, async (coin) => {
    try {
      coin.tfCandles = {};
      coin.tfPatterns = {};
      coin._timingStats = {};

      await Promise.all(scanTfs.map(async (tf) => {
        try {
          const limit = tfLimits[tf] || 100;
          const { data } = await fetchBinance(`/api/v3/klines?symbol=${coin.symbol}&interval=${tf}&limit=${limit}`, signal);
          const parsed = parseKlines(data);
          if (parsed.length >= 20) {
            coin.tfCandles[tf] = parsed;
            coin.lastPrice = parsed[parsed.length - 1].c;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;
          stats.fetchErrors++;
        }
      }));

      // Run strict causal Next Bar Open (t+1) backtest once per TF, then match against the 4 winning combos
      for (const tf of scanTfs) {
        const tfCombos = combos.filter(c => Array.isArray(c.tfs) && c.tfs.includes(tf));
        if (!tfCombos.length) continue;

        const rawCandles = coin.tfCandles[tf];
        if (!rawCandles || rawCandles.length < 33) continue;

        const btcAnchor = getTimingBtcAnchorTf('normal', tf);
        const btcPack = btcPacks[btcAnchor] || null;

        // Pad final element so backtestCoinTimeframe's internal slice(0, -1) walks up to the latest closed candle (n - 2 -> entry at n - 1 Open)
        const paddedCandles = [...rawCandles, rawCandles[rawCandles.length - 1]];
        const btTrades = backtestCoinTimeframe(coin, tf, paddedCandles, 'next_open', btcPack);
        const minFreshSigIdx = Math.max(26, rawCandles.length - 2 - maxBarsAgo);

        for (const tr of btTrades) {
          if (tr.outcome !== 'OPEN') continue;
          if (tr.signalIdx < minFreshSigIdx) continue;

          // Find matching winning combo(s) for this trade
          const matchedCombo = tfCombos.find((combo) => {
            if (combo.cat && tr.cat !== combo.cat) return false;
            if (combo.tier && combo.tier !== 'all' && tr.tier !== combo.tier) return false;
            if (!matchesSubCritFilter(tr, combo.subCrit || 'all')) return false;
            if (!matchesOfFilter(tr, combo.ofFilter || 'all')) return false;
            if (!matchesComboBias(tr, combo.biasFilter || 'all')) return false;
            if (!matchesComboTiming(combo.timingFilter || 'all', tr.timingGate || tr.timingVerdict)) return false;
            return true;
          });

          if (!matchedCombo) continue;

          const mtPrice = (tr.pattern && tr.pattern.zone) ? tr.pattern.zone.mt : tr.entryPrice;
          const catLabel = (typeof CAT_META !== 'undefined' && CAT_META[tr.cat]) ? CAT_META[tr.cat].label : tr.cat;
          const catShort = (typeof CAT_META !== 'undefined' && CAT_META[tr.cat]) ? CAT_META[tr.cat].short : tr.cat.toUpperCase();
          const uid = `NORMAL|${matchedCombo.id}|${coin.symbol}|${tf}|${tr.cat}|${tr.dir}|${tr.signalTime}`;
          const barsAgo = (rawCandles.length - 2) - tr.signalIdx;
          const ofRoleBadge = tr.ofRoleKey === 'eof' ? '🏛️ EOF' : (tr.ofRoleKey === 'dof' ? '🎯 Post-IDM DOF' : null);

          signals.push({
            uid,
            mode: 'NORMAL',
            comboId: matchedCombo.id,
            comboLabel: matchedCombo.label,
            comboStats: matchedCombo.stats,
            modeLabel: `🏆 ${matchedCombo.label} (Backtest t+1)`,
            symbol: coin.symbol,
            base: coin.base,
            rank: coin.rank,
            tf,
            dir: tr.dir,
            setup: `${catLabel} • ${tr.tierMeta ? tr.tierMeta.badge : `⚡ TIER ${tr.tier}`} (${tr.criteriaCount}/6)`,
            entry: tr.entryPrice,
            entryFmt: formatPrice(tr.entryPrice),
            mt: mtPrice,
            mtFmt: formatPrice(mtPrice),
            sl: tr.sl,
            slFmt: formatPrice(tr.sl),
            tp: tr.tp,
            tpFmt: formatPrice(tr.tp),
            rr: Number((tr.actualRR || 0).toFixed(2)),
            score: tr.score,
            grade: tr.grade,
            timingLabel: tr.timingGate ? tr.timingGate.shortLabel : matchedCombo.timingLabel,
            badges: [
              catShort,
              ofRoleBadge,
              `Tier ${tr.tier} (${tr.criteriaCount}/6)`,
              matchedCombo.subCritLabel,
              matchedCombo.biasLabel,
              matchedCombo.timingLabel,
              tr.criteria && tr.criteria.mt50 ? '═ 0.50 MT ✓' : null,
              tr.biasAligned ? '🧭 L9 Bias ✓' : '⚠️ Counter-Bias',
              tr.l11Aligned ? '🏛️ L11 ✓' : null,
              tr.hasFvg ? '◈ FVG' : null,
              tr.ofScore ? `📊 OF ${tr.ofScore}%` : null,
              'Next-Bar Open (t+1)',
              barsAgo <= 0 ? 'Closed Just Now' : `${barsAgo} bar ago`
            ].filter(Boolean),
            note: (tr.pattern && tr.pattern.summary) ? tr.pattern.summary : '',
            signalTime: tr.entryTime || tr.signalTime || Date.now()
          });
          stats.normalCount++;
          stats.byCombo[matchedCombo.id] = (stats.byCombo[matchedCombo.id] || 0) + 1;
          stats.byCategory[tr.cat] = (stats.byCategory[tr.cat] || 0) + 1;
        }
      }

      stats.coinsScanned++;
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
    }
  }, signal);

  signals.sort((a, b) => (a.rank - b.rank) || (b.score - a.score));

  return {
    meta: {
      ...stats,
      durationSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
      scannedAt: new Date().toISOString()
    },
    signals
  };
};
