/**
 * Browser-side 300-coin Normal SMC Mode scanner executed inside smc_orderflow.html.
 * Uses the exact same detectors, scoring, and causal backtest engine (Next Bar Open t+1) as the web app.
 *
 * ACTIVE SIGNAL COMBOS ONLY (4 Clean Unique Core Strategies — 4H, 15M & 1H):
 *   1. 4H    | Adv Order Block | Tier B | 0.50 MT + FVG | All Bias | All Times     | 6m Net: +₹7,913  • PF 1.61
 *   2. 1D    | Breaker Block   | Tier S | L4 Refined    | All Bias | GO Only (≥60) | 6m Net: +₹12,789 • PF 1.62
 *   3. 4H+1D | Reclaimed OB    | Tier B | FVG/BPR/VI    | All Bias | GO Only (≥60) | 6m Net: +₹4,353  • PF 1.56
 */
const DEFAULT_WINNING_COMBOS = [
  { id: '4H_ADV_OB_B_MT50', label: '4H • Adv Order Block • Tier B (0.50 MT Hold)', tfs: ['4h'], cat: 'adv_ob', tier: 'B', subCrit: 'mt50', subCritLabel: '0.50 MT Hold', ofFilter: 'all', biasFilter: 'all', biasLabel: 'All Bias', timingFilter: 'all', timingLabel: 'All Times', stats: '75.9% WR • +₹5,160 Net • PF 4.61' },
  { id: '15M_OF_B_ALL', label: '15M • Order Flow • Tier B (L9 Aligned)', tfs: ['15m'], cat: 'orderflow', tier: 'B', subCrit: 'all', subCritLabel: 'All Sub-Crit', ofFilter: 'all', biasFilter: 'aligned', biasLabel: 'L9 Aligned', timingFilter: 'all', timingLabel: 'All Times', stats: '71.4% WR • +₹2,464 Net • PF 3.80' },
  { id: '1H_REC_A_DISP_GO', label: '1H • Reclaimed OB • Tier A (Wick/3C GO)', tfs: ['1h'], cat: 'reclaimed', tier: 'A', subCrit: 'displacement', subCritLabel: 'Wick/3C/Disp', ofFilter: 'all', biasFilter: 'aligned', biasLabel: 'L9 Aligned', timingFilter: 'go', timingLabel: 'GO Only (≥60)', stats: '50.0% WR • +₹1,287 Net • PF 2.67' },
  { id: '4H_MIT_B_FVG_NR', label: '4H • Mitigation Block • Tier B (FVG NR)', tfs: ['4h'], cat: 'mitigation', tier: 'B', subCrit: 'fvgOverlap', subCritLabel: 'FVG/BPR/VI', ofFilter: 'all', biasFilter: 'aligned', biasLabel: 'L9 Aligned', timingFilter: 'no_red', timingLabel: 'No Red (<45)', stats: '30.0% WR • +₹1,072 Net • PF 2.39' }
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

  // Preload BTCUSDT timing anchors for all active timeframes (15M, 1H, 4H)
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

      // Run strict causal Next Bar Open (t+1) backtest once per TF, then match against the 4 clean core strategies (4H, 15M, 1H)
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
