/**
 * Browser-side 300-coin 3-mode scanner executed inside smc_orderflow.html.
 * Uses the exact same detectors, scoring, and causal filters as the web app.
 */
window.__runSmcTelegramScan = async function runSmcTelegramScan(cfg = {}) {
  const coinLimit = Math.max(5, Math.min(300, Number(cfg.coinLimit) || 300));
  const normalTfs = Array.isArray(cfg.normalTfs) && cfg.normalTfs.length ? cfg.normalTfs : ['1h', '4h', '1d'];
  const ofmExecTf = cfg.ofmExecTf || '1h';
  const ofmTargetRr = Number(cfg.ofmTargetRr) || 1.10;
  const kairiExecTf = cfg.kairiExecTf || '15m';
  const kairiTargetRr = Number(cfg.kairiTargetRr) || 1.50;
  const maxBarsAgo = cfg.maxBarsAgo !== undefined ? Number(cfg.maxBarsAgo) : 2;
  const concurrency = Math.max(1, Math.min(10, Number(cfg.concurrency) || 5));

  const ac = new AbortController();
  const signal = ac.signal;
  const startedAt = Date.now();

  // Sync app global states to match exact user criteria
  ofmState.category = 'aad';
  ofmState.execTf = ofmExecTf;
  ofmState.targetRr = ofmTargetRr;
  ofmState.onlyPocClear = true;
  ofmState.onlyHtfAligned = true;
  ofmState.blockFallingKnives = true;
  ofmState.onlyAPlus = true;

  gkmState.category = 'all';
  gkmState.execTf = kairiExecTf;
  gkmState.targetRr = kairiTargetRr;
  gkmState.dirFilter = 'all';
  gkmState.requireBase = true;
  gkmState.onlyHtfAligned = true;
  gkmState.skipWeakOb = true;
  gkmState.blockSideways = true;
  gkmState.killzonesOnly = false;
  gkmState.onlyAPlus = false;

  const coins = await loadTopCoins(coinLimit, signal);

  // Preload BTC timing anchors once across all required timeframes
  const anchorTfs = new Set(['15m', '1h', '4h', '1d']);
  const btcPacks = {};
  for (const tf of anchorTfs) {
    btcPacks[tf] = await ensureTimingBtcPack(tf, tf === '1h' ? 1000 : 260, null, null, signal);
  }
  marketTimingState.ofm.btcPack = btcPacks[getTimingBtcAnchorTf('ofm', ofmExecTf)] || btcPacks['1h'];
  marketTimingState.ofm.btcTf = getTimingBtcAnchorTf('ofm', ofmExecTf);
  marketTimingState.kairi.btcPack = btcPacks[getTimingBtcAnchorTf('kairi', kairiExecTf)] || btcPacks['1h'];
  marketTimingState.kairi.btcTf = getTimingBtcAnchorTf('kairi', kairiExecTf);

  const isAlreadySettled = (bars, signalIdx, isBull, sl, tp) => {
    for (let k = signalIdx + 1; k < bars.length; k++) {
      const b = bars[k];
      if (isBull) {
        if (b.l <= sl || b.h >= tp) return true;
      } else {
        if (b.h >= sl || b.l <= tp) return true;
      }
    }
    return false;
  };

  const signals = [];
  const stats = {
    coinsRequested: coinLimit,
    coinsLoaded: coins.length,
    coinsScanned: 0,
    fetchErrors: 0,
    normalCount: 0,
    ofmCount: 0,
    kairiCount: 0
  };

  const tfLimits = { '15m': 260, '1h': 1000, '4h': 200, '1d': 150 };
  const tfsToFetch = Array.from(new Set([...normalTfs, ofmExecTf, kairiExecTf, '1h']));

  await runPool(coins, concurrency, async (coin) => {
    try {
      coin.tfCandles = {};
      coin.tfPatterns = {};
      coin._timingStats = {};

      await Promise.all(tfsToFetch.map(async (tf) => {
        try {
          const limit = tfLimits[tf] || 200;
          const { data } = await fetchBinance(`/api/v3/klines?symbol=${coin.symbol}&interval=${tf}&limit=${limit}`, signal);
          const parsed = parseKlines(data);
          if (parsed.length >= 20) {
            coin.tfCandles[tf] = parsed;
            if (tf === '1h' || tf === '1d') {
              coin.lastPrice = parsed[parsed.length - 1].c;
            }
          }
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;
          stats.fetchErrors++;
        }
      }));

      // -----------------------------------------------------------------------
      // 1. NORMAL MODE: Adv Order Block | Tier B Only | 0.50 MT | L9 Bias | Confirmed t+1
      // -----------------------------------------------------------------------
      for (const tf of normalTfs) {
        const candles = coin.tfCandles[tf];
        if (!candles || candles.length < 32) continue;
        coin.tfPatterns[tf] = analyzeAllPatterns(candles, tf);
      }
      refineCoinPatternsCrossTF(coin);

      for (const tf of normalTfs) {
        const candles = coin.tfCandles[tf];
        const pats = coin.tfPatterns[tf] || [];
        if (!candles || !pats.length) continue;
        const btcAnchor = getTimingBtcAnchorTf('normal', tf);
        marketTimingState.normal.btcPack = btcPacks[btcAnchor] || btcPacks['1h'];
        marketTimingState.normal.btcTf = btcAnchor;

        for (const p of pats) {
          if (p.cat !== 'adv_ob') continue;
          if (p.tier !== 'B') continue;
          if (!(p.criteria && p.criteria.mt50)) continue;
          if (!p.biasAligned) continue;
          if (!(p.liveExec && p.liveExec.isConfirmedT1)) continue;

          ensurePatternTimingGate(coin, p);
          const zStart = (p.zone && candles[p.zone.startIdx]) ? candles[p.zone.startIdx].t : (p.zone ? p.zone.startIdx : 0);
          const tapT = (p.tapIdx !== undefined && candles[p.tapIdx]) ? candles[p.tapIdx].t : (candles[candles.length - 2] ? candles[candles.length - 2].t : 0);
          const mtPrice = p.zone ? p.zone.mt : p.plan.entry;
          const uid = `NORMAL|${coin.symbol}|${tf}|adv_ob|${p.dir}|${zStart}|${tapT}`;

          signals.push({
            uid,
            mode: 'NORMAL',
            modeLabel: '⚡ Normal SMC Mode',
            symbol: coin.symbol,
            base: coin.base,
            rank: coin.rank,
            tf,
            dir: p.dir,
            setup: `Adv Order Block • ${p.tierMeta ? p.tierMeta.badge : '⚡ TIER B'} (${p.criteriaCount}/6)`,
            entry: p.plan.entry,
            entryFmt: formatPrice(p.plan.entry),
            mt: mtPrice,
            mtFmt: formatPrice(mtPrice),
            sl: p.plan.sl,
            slFmt: formatPrice(p.plan.sl),
            tp: p.plan.tp,
            tpFmt: formatPrice(p.plan.tp),
            rr: Number((p.liveExec.liveRR || p.plan.rr || 0).toFixed(2)),
            score: p.score,
            grade: p.grade,
            timingLabel: p.timingGate ? p.timingGate.shortLabel : 'All',
            badges: [
              'Adv OB',
              'Tier B (3/6)',
              '═ 0.50 MT ✓',
              '🧭 L9 Bias ✓',
              p.l11Aligned ? '🏛️ L11 Aligned' : null,
              p.hasFvg ? 'FVG Overlap' : null,
              p.hasL4Refined ? '🔬 L4 Refined' : null
            ].filter(Boolean),
            note: p.liveExec.sub || p.summary || '',
            signalTime: tapT || Date.now()
          });
          stats.normalCount++;
        }
      }

      // -----------------------------------------------------------------------
      // 2. ORDER FLOW MODE: FORMULA AAD | 1H | A++ | POC Clear | 1H Aligned | No Knives
      // -----------------------------------------------------------------------
      const ofCandles = coin.tfCandles[ofmExecTf];
      const htf1h = coin.tfCandles['1h'];
      if (ofCandles && ofCandles.length >= 160 && htf1h && htf1h.length >= 30) {
        const vwapPack = computeDailyVWAPAndOHLC(ofCandles);
        const timingStats = buildTimingSeriesStats(ofCandles);
        const tfDurMs = getOfmTfDurationMs(ofmExecTf);
        const btcAnchor = getTimingBtcAnchorTf('ofm', ofmExecTf);
        const btcPack = btcPacks[btcAnchor] || btcPacks['1h'];
        const htfCache = new Map();
        const lastClosed = ofCandles.length - 2;
        const bestByDir = new Map();

        for (let off = 0; off <= maxBarsAgo; off++) {
          const idx = lastClosed - off;
          if (idx < 150) continue;
          const htfCtx = getCausalHTFCtxAtTime(htf1h, ofCandles[idx].t + tfDurMs, htfCache);
          const cands = analyzeCourseOrderFlowAtIndex(coin.symbol, ofmExecTf, ofCandles, idx, htfCtx, vwapPack);
          for (const s of cands) {
            if (s.category !== 'aad') continue;
            if (!s.pocClear || !s.htfAligned || s.isFallingKnife || s.grade !== 'A++') continue;
            if (isAlreadySettled(ofCandles, idx, s.dir === 'bull', s.sl, s.tp)) continue;
            s.barsAgo = off;
            s.timingGate = evaluateModeMarketTimingGate('ofm', timingStats, idx, ofmExecTf, s.dir, btcPack, btcAnchor);
            const key = `aad_${s.dir}`;
            if (!bestByDir.has(key) || s.barsAgo < bestByDir.get(key).barsAgo || (s.barsAgo === bestByDir.get(key).barsAgo && s.score > bestByDir.get(key).score)) {
              bestByDir.set(key, s);
            }
          }
        }

        for (const s of bestByDir.values()) {
          const uid = `OFM|${s.symbol}|${s.execTf}|aad|${s.dir}|${s.time}`;
          signals.push({
            uid,
            mode: 'OFM',
            modeLabel: '📊 Order Flow Mode',
            symbol: s.symbol,
            base: coin.base,
            rank: coin.rank,
            tf: s.execTf,
            dir: s.dir,
            setup: `${s.title} • ${s.grade} (${s.score}%)`,
            entry: s.entry,
            entryFmt: formatPrice(s.entry),
            mt: s.poc,
            mtFmt: formatPrice(s.poc),
            sl: s.sl,
            slFmt: formatPrice(s.sl),
            tp: s.tp,
            tpFmt: formatPrice(s.tp),
            rr: s.rr,
            score: s.score,
            grade: s.grade,
            timingLabel: s.timingGate ? s.timingGate.shortLabel : 'All',
            badges: [
              'FORMULA AAD',
              '💎 A++',
              'POC Clear ✓',
              '1H Aligned ✓',
              `Shape: ${s.profileShape}`,
              s.barsAgo === 0 ? 'Closed Just Now' : `${s.barsAgo} bar ago`
            ],
            note: s.reason || '',
            signalTime: s.time || Date.now()
          });
          stats.ofmCount++;
        }
      }

      // -----------------------------------------------------------------------
      // 3. GUARDEER KAIRI MODE: All Setups | 15m | App Default Strict Guardrails
      // -----------------------------------------------------------------------
      const kBars = coin.tfCandles[kairiExecTf];
      if (kBars && kBars.length >= 80 && htf1h && htf1h.length >= 40) {
        const atrs = computeKairiAtrArray(kBars, 14);
        const timingStats = buildTimingSeriesStats(kBars);
        const tfDurMs = getOfmTfDurationMs(kairiExecTf);
        const btcAnchor = getTimingBtcAnchorTf('kairi', kairiExecTf);
        const btcPack = btcPacks[btcAnchor] || btcPacks['1h'];
        const htfCache = new Map();
        const bestByKey = new Map();

        for (let off = 0; off <= maxBarsAgo; off++) {
          const idx = kBars.length - 2 - off;
          if (idx < 60) continue;
          const htfCtx = getCausalKairiHTF(htf1h, kBars[idx].t + tfDurMs, htfCache);
          const cands = analyzeKairiAtIndex(coin.symbol, kairiExecTf, kBars, atrs, idx, htfCtx, kairiTargetRr, off);
          for (const s of cands) {
            if (!passesGkmFilters(s)) continue;
            if (isAlreadySettled(kBars, idx, s.dir === 'bull', s.sl, s.tp)) continue;
            s.timingGate = evaluateModeMarketTimingGate('kairi', timingStats, idx, kairiExecTf, s.dir, btcPack, btcAnchor);
            const key = `${s.category}_${s.dir}`;
            if (!bestByKey.has(key) || s.barsAgo < bestByKey.get(key).barsAgo || (s.barsAgo === bestByKey.get(key).barsAgo && s.conf > bestByKey.get(key).conf)) {
              bestByKey.set(key, s);
            }
          }
        }

        for (const s of bestByKey.values()) {
          const uid = `KAIRI|${s.symbol}|${s.execTf}|${s.category}|${s.dir}|${s.time}`;
          signals.push({
            uid,
            mode: 'KAIRI',
            modeLabel: '🎯 Guardeer Kairi Mode',
            symbol: s.symbol,
            base: coin.base,
            rank: coin.rank,
            tf: s.execTf,
            dir: s.dir,
            setup: `${s.title} • ${s.grade} (${s.conf}%)`,
            entry: s.entry,
            entryFmt: formatPrice(s.entry),
            mt: null,
            mtFmt: null,
            sl: s.sl,
            slFmt: formatPrice(s.sl),
            tp: s.tp,
            tpFmt: formatPrice(s.tp),
            rr: s.rr,
            score: s.conf,
            grade: s.grade,
            timingLabel: s.timingGate ? s.timingGate.shortLabel : 'All',
            badges: [
              s.category.toUpperCase(),
              s.sessionTag,
              'Base ✓',
              '1H Anchor ✓',
              `Vol ${s.volRatio}×`,
              s.barsAgo === 0 ? 'Closed Just Now' : `${s.barsAgo} bar ago`
            ].filter(Boolean),
            note: s.reason || '',
            signalTime: s.time || Date.now()
          });
          stats.kairiCount++;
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
