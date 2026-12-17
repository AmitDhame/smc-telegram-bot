/**
 * Browser-side 300-coin Normal SMC Mode scanner executed inside smc_orderflow.html.
 * Uses the exact same detectors, scoring, and causal backtest engine as the web app.
 */
window.__runSmcTelegramScan = async function runSmcTelegramScan(cfg = {}) {
  const coinLimit = Math.max(5, Math.min(300, Number(cfg.coinLimit) || 300));
  const normalTfs = Array.isArray(cfg.normalTfs) && cfg.normalTfs.length ? cfg.normalTfs : ['4h'];
  const normalCats = Array.isArray(cfg.normalCats) && cfg.normalCats.length
    ? cfg.normalCats
    : ['adv_ob', 'orderflow', 'mitigation', 'reclaimed'];
  const normalTier = cfg.normalTier || 'B';
  const normalSubCrit = cfg.normalSubCrit || 'all';
  const normalOfFilter = cfg.normalOfFilter || 'all';
  const normalBiasFilter = cfg.normalBiasFilter || 'all';
  const normalTimingFilter = cfg.normalTimingFilter || 'all';
  const maxBarsAgo = cfg.maxBarsAgo !== undefined ? Number(cfg.maxBarsAgo) : 1;
  const concurrency = Math.max(1, Math.min(10, Number(cfg.concurrency) || 6));

  const ac = new AbortController();
  const signal = ac.signal;
  const startedAt = Date.now();

  if (typeof marketTimingState !== 'undefined' && marketTimingState.normal) {
    marketTimingState.normal.filter = normalTimingFilter;
  }

  const coins = await loadTopCoins(coinLimit, signal);

  // Preload BTCUSDT timing anchors for the configured Normal Mode timeframe(s)
  const btcPacks = {};
  const anchorTfs = new Set(normalTfs.map(tf => getTimingBtcAnchorTf('normal', tf)));
  for (const bTf of anchorTfs) {
    btcPacks[bTf] = await ensureTimingBtcPack(bTf, 260, null, null, signal);
  }

  const signals = [];
  const stats = {
    coinsRequested: coinLimit,
    coinsLoaded: coins.length,
    coinsScanned: 0,
    fetchErrors: 0,
    normalCount: 0,
    byCategory: { adv_ob: 0, orderflow: 0, mitigation: 0, reclaimed: 0 }
  };

  const tfLimits = { '15m': 120, '1h': 120, '4h': 100, '1d': 100, '1w': 100 };

  await runPool(coins, concurrency, async (coin) => {
    try {
      coin.tfCandles = {};
      coin.tfPatterns = {};
      coin._timingStats = {};

      await Promise.all(normalTfs.map(async (tf) => {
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

      // -----------------------------------------------------------------------
      // NORMAL SMC MODE (4H): Exact Backtest Next-Bar Open (t+1) Parity
      // Categories: Adv OB + Order Flow (OF + Δ) + Mitigation Block + Reclaimed OB
      // Tier B Only (3/6) | Sub-Criteria: All Block Variants | OF: All Setups | Bias: All Signals
      // -----------------------------------------------------------------------
      for (const tf of normalTfs) {
        const rawCandles = coin.tfCandles[tf];
        if (!rawCandles || rawCandles.length < 33) continue;

        const btcAnchor = getTimingBtcAnchorTf('normal', tf);
        const btcPack = btcPacks[btcAnchor] || null;

        // Pad final element so backtestCoinTimeframe's internal slice(0, -1) walks up to the latest closed candle (n - 2 -> entry at n - 1 Open)
        const paddedCandles = [...rawCandles, rawCandles[rawCandles.length - 1]];
        const btTrades = backtestCoinTimeframe(coin, tf, paddedCandles, 'next_open', btcPack);
        const minFreshSigIdx = Math.max(26, rawCandles.length - 2 - maxBarsAgo);

        for (const tr of btTrades) {
          if (normalCats.length && !normalCats.includes(tr.cat)) continue;
          if (normalTier !== 'all' && tr.tier !== normalTier) continue;
          if (!matchesSubCritFilter(tr, normalSubCrit)) continue;
          if (!matchesOfFilter(tr, normalOfFilter)) continue;

          if (normalBiasFilter === 'l11' && !(tr.l11Aligned && tr.biasAligned)) continue;
          if (normalBiasFilter === 'aligned' && !tr.biasAligned) continue;
          if (normalBiasFilter === 'counter' && (tr.biasAligned && tr.l11Aligned)) continue;

          if (!passesModeTimingFilter('normal', tr.timingGate || tr.timingVerdict)) continue;
          if (tr.outcome !== 'OPEN') continue;
          if (tr.signalIdx < minFreshSigIdx) continue;

          const mtPrice = (tr.pattern && tr.pattern.zone) ? tr.pattern.zone.mt : tr.entryPrice;
          const catLabel = (typeof CAT_META !== 'undefined' && CAT_META[tr.cat]) ? CAT_META[tr.cat].label : tr.cat;
          const catShort = (typeof CAT_META !== 'undefined' && CAT_META[tr.cat]) ? CAT_META[tr.cat].short : tr.cat.toUpperCase();
          const uid = `NORMAL|${coin.symbol}|${tf}|${tr.cat}|${tr.dir}|${tr.signalTime}`;
          const barsAgo = (rawCandles.length - 2) - tr.signalIdx;
          const ofRoleBadge = tr.ofRoleKey === 'eof' ? '🏛️ EOF' : (tr.ofRoleKey === 'dof' ? '🎯 Post-IDM DOF' : null);

          signals.push({
            uid,
            mode: 'NORMAL',
            modeLabel: '⚡ Normal SMC Mode (Backtest t+1)',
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
            timingLabel: tr.timingGate ? tr.timingGate.shortLabel : 'All',
            badges: [
              catShort,
              ofRoleBadge,
              `Tier ${tr.tier} (${tr.criteriaCount}/6)`,
              'All Variants',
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
          if (stats.byCategory[tr.cat] !== undefined) stats.byCategory[tr.cat]++;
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
