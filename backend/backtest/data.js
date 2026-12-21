// Shared by backtest.js and train.js: Binance 5m candles (cached) or synthetic data, plus the trade-exit rule.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { profiles } from '../src/config.js';
import { computeRow, windowChange } from '../src/metrics.js';

const p = profiles.spot;
const CACHE = fileURLToPath(new URL('./cache/', import.meta.url));
export const FIVE = 300_000, DAY = 288; // 5m candles per day
const STABLE = /^(USDC|FDUSD|TUSD|USDP|DAI|BUSD|USD1|XUSD|AEUR|EUR|EURI|PAXG)/;

const get = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
};

// candle = [openTime, high, low, close, closeTime, quoteVolume]
async function loadReal(days, top) {
  fs.mkdirSync(CACHE, { recursive: true });
  const syms = (await get(`${p.rest}/ticker/24hr`))
    .filter((t) => /^[A-Z0-9]+USDT$/.test(t.symbol) && !STABLE.test(t.symbol))
    .sort((a, b) => b.quoteVolume - a.quoteVolume)
    .slice(0, top)
    .map((t) => t.symbol);
  const data = {};
  for (const s of syms) {
    const file = `${CACHE}${s}-${days}d.json`;
    if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < 3600e3) { // cache valid 1h so retrains see fresh data
      data[s] = JSON.parse(fs.readFileSync(file)); continue; }
    const end = Date.now();
    let cur = end - days * 864e5, all = [];
    while (cur < end) {
      const k = await get(`${p.rest}/klines?symbol=${s}&interval=5m&startTime=${cur}&limit=1000`);
      all = all.concat(k.map((c) => [c[0], +c[2], +c[3], +c[4], +c[6], +c[7]]));
      if (k.length < 1000) break;
      cur = k[k.length - 1][6] + 1;
    }
    fs.writeFileSync(file, JSON.stringify(all));
    data[s] = all;
    console.log('downloaded', s, all.length);
  }
  return data;
}

// Random walk. edge=true adds slowly drifting trends (so past trend predicts the future) to prove
// the learner CAN find an edge when one exists; edge=false has none (it must refuse to turn on).
function loadSynthetic(days, edge) {
  const data = {}, t0 = Math.floor(Date.now() / FIVE) * FIVE - days * DAY * FIVE;
  for (let i = 0; i < 30; i++) {
    let px = 10 + Math.random() * 100, drift = 0, lv = 0;
    const k = [];
    for (let j = 0; j < days * DAY; j++) {
      drift = edge ? 0.995 * drift + (Math.random() - 0.5) * 0.0003 : 0;
      const open = px;
      px *= 1 + drift + (Math.random() - 0.5) * 0.014;
      lv = 0.97 * lv + (Math.random() - 0.5) * 0.3; // slowly varying volume so relative volume is not constant
      k.push([t0 + j * FIVE, Math.max(open, px) * 1.001, Math.min(open, px) * 0.999, px, t0 + (j + 1) * FIVE - 1, 25_000 * Math.exp(lv)]);
    }
    data[i === 0 ? 'BTCUSDT' : `S${i}USDT`] = k;
  }
  return data;
}

export const loadData = ({ days, top, synthetic, edge }) => (synthetic ? loadSynthetic(days, edge) : loadReal(days, top));

// Walk forward candle by candle: stop first, then target, else sell at the horizon close.
export const makeExit = ({ H, TARGET, STOP }) => (k, j) => {
  const entry = k[j][3];
  for (let m = j + 1; m <= j + H; m++) {
    if (STOP && k[m][2] <= entry * (1 - STOP / 100)) return { out: -STOP, how: 'stop' };
    if (TARGET && k[m][1] >= entry * (1 + TARGET / 100)) return { out: TARGET, how: 'target' };
  }
  return { out: (k[j + H][3] / entry - 1) * 100, how: 'timeout' };
};

// BTC's change over the window ending at candle open-time T (null if BTC is not in the data).
export function btcAt(data, idxOf, T, p) {
  const k = data.BTCUSDT, j = idxOf.BTCUSDT?.get(T);
  if (!k || j == null || j < 13) return null;
  const history = k.slice(j - 13, j + 1).map((c) => ({ t: c[4], p: c[3] }));
  const w = windowChange(history, k[j][4], p.windowMs);
  return w.spanMs >= p.windowMs * 0.9 ? w.change : null;
}

// The same row the live server builds, from candles (null if the coin is too illiquid).
// Spread is live-only (Binance has no spread history), so spreadPct stays null here.
export function rowAt(symbol, k, j, p, btc) {
  let q = 0, v1h = 0;
  for (let m = j - DAY + 1; m <= j; m++) q += k[m][5];
  if (q < p.minVolume) return null;
  for (let m = j - 11; m <= j; m++) v1h += k[m][5];
  const history = k.slice(j - 13, j + 1).map((c) => ({ t: c[4], p: c[3] }));
  return computeRow(symbol, { history, q, o: k[j - DAY][3], h: 0, l: 0, v1h }, k[j][4], p, { btc });
}
