import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
const DRY_RUN = String(process.env.DRY_RUN || 'false').toLowerCase() === 'true';
const SEND_HEARTBEAT = String(process.env.SEND_HEARTBEAT || 'false').toLowerCase() === 'true';
const COIN_LIMIT = Math.max(5, Math.min(300, Number(process.env.COIN_LIMIT || 300)));
const STATE_FILE = path.resolve(process.env.STATE_FILE || path.join(__dirname, 'sent_signals.json'));
const PRUNE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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

function formatSignalMessage(s) {
  const dirIcon = s.dir === 'bull' ? '🟢 LONG ▲' : '🔴 SHORT ▼';
  const basePair = `${s.base}_USDT`;
  const tvUrl = `https://www.tradingview.com/chart/?symbol=BINANCE:${encodeURIComponent(s.symbol)}`;
  const bnUrl = `https://www.binance.com/en/trade/${encodeURIComponent(basePair)}`;
  const mtLine = s.mtFmt
    ? `\n🎯 <b>${s.mode === 'OFM' ? 'POC' : '0.50 MT'}:</b> <code>$${escTg(s.mtFmt)}</code>`
    : '';

  return [
    `${escTg(s.modeLabel)}`,
    `<b>${escTg(s.symbol)}</b> • <b>${escTg(String(s.tf).toUpperCase())}</b> • ${dirIcon} • Rank #${s.rank}`,
    `📌 <b>Setup:</b> ${escTg(s.setup)}`,
    ``,
    `💰 <b>Entry:</b> <code>$${escTg(s.entryFmt)}</code>${mtLine}`,
    `🛑 <b>Stop Loss:</b> <code>$${escTg(s.slFmt)}</code>`,
    `✅ <b>Target TP:</b> <code>$${escTg(s.tpFmt)}</code> (<b>1:${escTg(s.rr)}</b>)`,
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

async function sendTelegramMessage(htmlText) {
  const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) return data;
    if (res.status === 429 && data.parameters && data.parameters.retry_after) {
      const waitMs = (Number(data.parameters.retry_after) + 1) * 1000;
      await new Promise(r => setTimeout(r, waitMs));
      continue;
    }
    throw new Error(`Telegram API error (${res.status}): ${data.description || JSON.stringify(data)}`);
  }
  throw new Error('Telegram sendMessage failed after 3 attempts');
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
      normalTfs: ['1h', '4h', '1d'],
      ofmExecTf: '1h',
      ofmTargetRr: 1.10,
      kairiExecTf: '15m',
      kairiTargetRr: 1.50,
      maxBarsAgo: 2,
      concurrency: 5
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
    for (const s of newSignals) {
      const msg = formatSignalMessage(s);
      await sendTelegramMessage(msg);
      sentState[s.uid] = Date.now();
      sentCount++;
      await new Promise(r => setTimeout(r, 380));
    }

    if (newSignals.length === 0 && SEND_HEARTBEAT) {
      const hb = [
        `✅ <b>SMC 3-Mode Scanner Active</b>`,
        `📊 Scanned: <b>${meta.coinsScanned}/${meta.coinsLoaded}</b> Top USDT Coins in <b>${meta.durationSec}s</b>`,
        `• Normal (Adv OB | Tier B | 0.50 MT | L9 Bias | 1H/4H/1D): <b>${meta.normalCount} active</b> (0 new)`,
        `• Order Flow (FORMULA AAD | 1H | A++): <b>${meta.ofmCount} active</b> (0 new)`,
        `• Kairi (All Setups | 15m): <b>${meta.kairiCount} active</b> (0 new)`,
        `🕒 ${escTg(formatIstTime(Date.now()))}`
      ].join('\n');
      await sendTelegramMessage(hb);
    }

    await saveState(STATE_FILE, sentState);
    console.log(`[Done] Sent ${sentCount} Telegram notification(s).`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
}

main().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
