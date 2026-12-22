import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

dns.setDefaultResultOrder('ipv4first');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const DRY_RUN = String(process.env.DRY_RUN || 'false').toLowerCase() === 'true';
const SEND_HEARTBEAT = String(process.env.SEND_HEARTBEAT || 'false').toLowerCase() === 'true';
const COIN_LIMIT = Math.max(5, Math.min(300, Number(process.env.COIN_LIMIT || 300)));
const STATE_FILE = path.resolve(process.env.STATE_FILE || path.join(__dirname, 'sent_signals.json'));
const PRUNE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 4 Active Winning Combos (Timeframe-Wise #1 Winners — Next Bar Open t+1)
 * All previous old signal criteria have been removed.
 */
const WINNING_COMBOS = [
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

function escTg(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatIstTime(ms) {
  return new Date(ms || Date.now()).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }) + ' IST';
}

function cleanCopyNum(v) {
  return String(v == null ? '' : v).replace(/[$,\s]/g, '');
}

function formatSignalMessage(s) {
  const dirIcon = s.dir === 'bull' ? '🟢 LONG ▲' : '🔴 SHORT ▼';
  const basePair = `${s.base}_USDT`;
  const tvUrl = `https://www.tradingview.com/chart/?symbol=BINANCE:${encodeURIComponent(s.symbol)}`;
  const bnUrl = `https://www.binance.com/en/trade/${encodeURIComponent(basePair)}`;
  const mtLine = s.mtFmt
    ? `\n🎯 <b>0.50 MT ($):</b> <code>${escTg(cleanCopyNum(s.mtFmt))}</code>`
    : '';
  const statsLine = s.comboStats
    ? `📈 <b>Backtest Edge:</b> ${escTg(s.comboStats)}`
    : '';

  return [
    `${escTg(s.modeLabel)}`,
    `<b>${escTg(s.symbol)}</b> • <b>${escTg(String(s.tf).toUpperCase())}</b> • ${dirIcon} • Rank #${s.rank}`,
    `📌 <b>Setup:</b> ${escTg(s.setup)}`,
    statsLine,
    ``,
    `💰 <b>Entry ($):</b> <code>${escTg(cleanCopyNum(s.entryFmt))}</code>${mtLine}`,
    `🛑 <b>Stop Loss ($):</b> <code>${escTg(cleanCopyNum(s.slFmt))}</code>`,
    `✅ <b>Target TP ($):</b> <code>${escTg(cleanCopyNum(s.tpFmt))}</code> (<b>1:${escTg(s.rr)}</b>)`,
    ``,
    `🏷️ <b>Filters:</b> ${escTg(s.badges.join(' | '))}`,
    `🕒 <b>Timing Gate:</b> ${escTg(s.timingLabel)} • ${escTg(formatIstTime(s.signalTime))}`,
    s.note ? `📝 <i>${escTg(s.note.slice(0, 220))}</i>` : '',
    `🔗 <a href="${bnUrl}">Binance</a> • <a href="${tvUrl}">TradingView</a>`
  ].filter(Boolean).join('\n');
}

async function loadState(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const entries = parsed && typeof parsed === 'object' ? parsed : {};
    const cutoff = Date.now() - PRUNE_AGE_MS;
    const pruned = {};
    for (const [k, ts] of Object.entries(entries)) {
      if (Number(ts) >= cutoff) pruned[k] = Number(ts);
    }
    return pruned;
  } catch {
    return {};
  }
}

async function saveState(filePath, stateObj) {
  await fs.writeFile(filePath, JSON.stringify(stateObj, null, 2), 'utf8');
}

function postJsonIpv4(urlStr, payload, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request(
      urlStr,
      {
        method: 'POST',
        family: 4,
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let data = {};
          try { data = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode || 0, ok: res.statusCode >= 200 && res.statusCode < 300, data, raw });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`Request timed out after ${timeoutMs}ms`)));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function sendTelegramMessage(htmlText) {
  const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
  let lastErr = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await postJsonIpv4(url, {
        chat_id: CHAT_ID,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      }, 15000);
      if (res.ok && res.data && res.data.ok) return res.data;
      if (res.status === 429 && res.data && res.data.parameters && res.data.parameters.retry_after) {
        const waitMs = (Number(res.data.parameters.retry_after) + 1) * 1000;
        await new Promise(r => setTimeout(r, waitMs));
        continue;
      }
      lastErr = new Error(`Telegram API error (${res.status}): ${(res.data && res.data.description) || res.raw || 'Unknown'}`);
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw lastErr;
      }
    } catch (err) {
      lastErr = err;
      if (err && err.message && err.message.startsWith('Telegram API error (4')) {
        throw err;
      }
    }
    const backoffMs = Math.min(12000, attempt * 2000);
    console.warn(`[Telegram retry ${attempt}/5] ${lastErr ? lastErr.message : 'Network error'} — waiting ${backoffMs}ms`);
    await new Promise(r => setTimeout(r, backoffMs));
  }
  throw lastErr || new Error('Telegram sendMessage failed after 5 attempts');
}

async function startLocalServer() {
  const htmlPath = path.join(__dirname, 'smc_orderflow.html');
  const corePath = path.join(__dirname, 'scanner_core.js');
  const [rawHtml, coreJs] = await Promise.all([
    fs.readFile(htmlPath, 'utf8'),
    fs.readFile(corePath, 'utf8')
  ]);

  // Disable initial DOMContentLoaded auto-scan so we control the unified 300-coin scan
  const patchedHtml = rawHtml.replace(
    "window.addEventListener('DOMContentLoaded', startScan);",
    "window.__SMC_BOT_BOOT__ = true;"
  );

  const server = http.createServer((req, res) => {
    if (req.url === '/scanner_core.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(coreJs);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(patchedHtml);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function main() {
  if (!DRY_RUN && (!BOT_TOKEN || !CHAT_ID)) {
    throw new Error('Missing TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID environment variables.');
  }

  const sentState = await loadState(STATE_FILE);
  const { server, baseUrl } = await startLocalServer();
  let browser = null;

  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const context = await browser.newContext();
    context.setDefaultTimeout(180000);
    const page = await context.newPage();

    page.on('pageerror', (err) => {
      console.error('[Page Error]', err.message);
    });

    await page.goto(`${baseUrl}/smc_orderflow.html`, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ url: `${baseUrl}/scanner_core.js` });

    const scanResult = await page.evaluate(async (cfg) => {
      return await window.__runSmcTelegramScan(cfg);
    }, {
      coinLimit: COIN_LIMIT,
      combos: WINNING_COMBOS,
      maxBarsAgo: 1,
      concurrency: 6
    });

    const { meta, signals } = scanResult;
    console.log('[Scan Meta]', JSON.stringify(meta));

    const newSignals = signals.filter(s => !sentState[s.uid]);
    console.log(`[Signals] Total matched: ${signals.length}, New unsent: ${newSignals.length}`);

    if (DRY_RUN) {
      for (const s of newSignals.slice(0, 10)) {
        console.log('--- DRY RUN SIGNAL ---\n' + formatSignalMessage(s));
      }
      return;
    }

    let sentCount = 0;
    let sendFailed = 0;
    try {
      for (const s of newSignals) {
        try {
          const msg = formatSignalMessage(s);
          await sendTelegramMessage(msg);
          sentState[s.uid] = Date.now();
          sentCount++;
          await new Promise(r => setTimeout(r, 380));
        } catch (err) {
          sendFailed++;
          console.error(`[Send Failed] ${s.uid}:`, err && err.message ? err.message : err);
        }
      }

      if (newSignals.length === 0 && SEND_HEARTBEAT) {
        const comboLines = WINNING_COMBOS.map(c => {
          const cnt = (meta.byCombo && meta.byCombo[c.id]) || 0;
          return `• ${escTg(c.label)} (${escTg(c.subCritLabel)} | ${escTg(c.biasLabel)} | ${escTg(c.timingLabel)}): <b>${cnt} active</b>`;
        });
        const hb = [
          `✅ <b>SMC Normal Mode Scanner Active (4 Winning Combos)</b>`,
          `📊 Scanned: <b>${meta.coinsScanned}/${meta.coinsLoaded}</b> Top USDT Coins (1H, 4H, 1D) in <b>${meta.durationSec}s</b>`,
          ...comboLines,
          `Total: <b>${meta.normalCount} active</b> (0 new)`,
          `🕒 ${escTg(formatIstTime(Date.now()))}`
        ].join('\n');
        await sendTelegramMessage(hb);
      }
    } finally {
      await saveState(STATE_FILE, sentState);
    }

    console.log(`[Done] Sent ${sentCount} Telegram notification(s)${sendFailed ? `, failed ${sendFailed}` : ''}.`);
    if (sendFailed > 0 && sentCount === 0) {
      throw new Error(`All ${sendFailed} Telegram message(s) failed to send.`);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
}

main().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
