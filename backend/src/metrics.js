import { model, predict } from './model.js';

// ---- YOUR CUSTOMIZATION POINT ------------------------------------------
// 1) customMetrics: each gets (history, row) and returns a number. They are
//    added to every row (row.x.<name>) and shown as extra table columns.
//    history = [{ t, p }] oldest -> newest.
export const customMetrics = {
  // Example: high-low range over the stored history, in %.
  range: (history) => {
    const ps = history.map((h) => h.p);
    const lo = Math.min(...ps);
    return lo ? ((Math.max(...ps) - lo) / lo) * 100 : 0;
  },
};

// 2) strategies: which coins count as "winners" (qualify) and how they rank (score).
//    Only coins with change > 0 are ever listed. p = the mode's profile (config.js).
// Every check a coin must pass to be a signal (label shown to the user when it fails).
// All of these can be backtested/trained except spread (Binance has no spread history).
export const checks = (p) => [
  [`up ≥ ${p.minChange}% in ${p.windowMs / 60000}m`, (r) => r.change >= p.minChange],
  [`not rising on ${p.trendMin}m`, (r) => (r['c' + p.trendMin] ?? 0) > 0],
  [`falling on ${p.confirmMin}m`, (r) => (r['c' + p.confirmMin] ?? 0) >= 0],
  ['trend not steady', (r) => r.consistency >= p.minConsistency],
  ['pulled back from high', (r) => r.pullback <= r.change * 0.5],
  [`RSI above ${p.maxRsi}`, (r) => r.rsi == null || r.rsi <= p.maxRsi],
  [`rel. volume below ${p.minRelVol}×`, (r) => r.relVol == null || r.relVol >= p.minRelVol],
  [`BTC down more than ${-p.btcFloor}%`, (r) => r.btc == null || r.btc >= p.btcFloor],
]; // unknown data (null) never blocks a coin
export const failed = (r, p) => checks(p).filter(([, ok]) => !ok(r)).map(([label]) => label);
export const baseRule = (r, p) => checks(p).every(([, ok]) => ok(r)); // the trainer's baseline
export const spreadOk = (r, p) => r.spreadPct == null || r.spreadPct <= p.maxSpread; // live only

export const strategies = {
  // Spot: baseRule + spread, and - once `npm run train` has found a model that beats it on unseen data -
  // also a learned win-probability >= threshold. Score = that probability (or the old formula).
  spot: {
    qualify: (r, p) => baseRule(r, p) && spreadOk(r, p) && (r.prob == null || !model || r.prob >= model.threshold),
    score: (r) => (r.prob != null ? r.prob * 100 : r.change * r.consistency - r.pullback),
    why: (r, p) => [
      ...failed(r, p),
      ...(spreadOk(r, p) ? [] : [`spread above ${p.maxSpread}%`]),
      ...(r.prob != null && model && r.prob < model.threshold ? ['low win probability'] : []),
    ],
  },
};
// -------------------------------------------------------------------------

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

// ---- Momentum exhaustion warning bands (on the 1h gain). WARNINGS ONLY, never a buy/sell rule. ----
export const EXTENSION = [
  [20, 4, 'Highly extended'],
  [10, 3, 'Chasing risk'],
  [5, 2, 'Needs stronger confirmation'],
  [3, 1, 'Investigate'],
];
export function extension(change) {
  for (const [min, level, label] of EXTENSION) if (change >= min) return { level, label };
  return { level: 0, label: null };
}

// ---- Momentum Quality Score, 0-100. Initial weights to TEST (npm run train prints how each bucket did), not validated probabilities. ----
export const QUALITY_WEIGHTS = { momentum: 20, trend15: 20, confirm5: 15, relVol: 15, pullback: 15, btc: 10, liquidity: 5 };
// Rewards gains up to 5%; fades beyond that (10% -> 0.7, 20% -> 0.3) because big moves are often exhausted.
export const momentumFactor = (c) => (c <= 0 ? 0 : c <= 5 ? c / 5 : c <= 10 ? 1 - (c - 5) * 0.06 : c <= 20 ? 0.7 - (c - 10) * 0.04 : Math.max(0.1, 0.3 - (c - 20) * 0.01));
export function quality(r, p) {
  const f = {
    momentum: momentumFactor(r.change / p.scale), // window momentum (15m gains are scaled up to the 1h yardstick)
    trend15: clamp((r['c' + p.trendMin] ?? 0) / p.trendFull), // shorter trend window (1h: +1% in 15m = full marks)
    confirm5: clamp((r['c' + p.confirmMin] ?? 0) / p.confirmFull), // shortest window (1h: +0.3% in 5m = full marks)
    relVol: r.relVol == null ? 0.5 : clamp((r.relVol - 1) / 1.5), // 1x = 0, 2.5x = full; unknown = neutral
    pullback: 0.5 * clamp(1 - r.pullback / Math.max(r.change * 0.5, 0.01)) + 0.5 * clamp((r.consistency - 0.5) / 0.4), // small pullback + steady steps
    btc: r.btc == null ? 0.5 : clamp((r.btc - p.btcFloor) / (p.scale - p.btcFloor)), // floor = 0, +1% (1h) = full
    liquidity: 0.5 * (r.spreadPct == null ? 0.5 : clamp(1 - r.spreadPct / p.maxSpread)) + 0.5 * clamp((Math.log10(r.volume24h + 1) - 6.3) / 1.7), // tight spread + deep 24h volume ($2M = 0, $100M = full)
  };
  let score = 0;
  const parts = {};
  for (const k of Object.keys(QUALITY_WEIGHTS)) {
    const pts = QUALITY_WEIGHTS[k] * f[k];
    parts[k] = +pts.toFixed(1);
    score += pts;
  }
  return { score: +score.toFixed(1), label: score >= p.qStrong ? 'Strong candidate' : score >= p.qWatch ? 'Watch' : 'Ignore', parts };
}

export const WINDOWS = [1, 5, 15, 60]; // minutes, exposed as row.c1 / c5 / c15 / c60

// % change from the price at (now - windowMs) to the latest. The start price is interpolated
// between the two points around it (backfilled candles are 1m apart); if history is shorter
// than the window it falls back to the oldest point and spanMs reports the shorter span.
export function windowChange(history, now, windowMs) {
  const from = now - windowMs;
  const last = history[history.length - 1];
  const i = history.findLastIndex((h) => h.t <= from);
  let ref = history[0];
  if (i >= 0) {
    const a = history[i];
    const b = history[i + 1];
    ref = { t: from, p: b && b.t > a.t ? a.p + ((b.p - a.p) * (from - a.t)) / (b.t - a.t) : a.p };
  }
  return { change: ref.p ? ((last.p - ref.p) / ref.p) * 100 : 0, spanMs: last.t - ref.t };
}

// n evenly spaced samples across [from, now]: % change vs the first, or raw prices if abs.
export function sampleSeries(history, from, now, n, abs = false) {
  const step = (now - from) / (n - 1);
  const out = [];
  let i = 0;
  let base = null;
  for (let k = 0; k < n; k++) {
    const t = from + k * step;
    while (i + 1 < history.length && history[i + 1].t <= t) i++;
    const p = history[i].p;
    base ??= p;
    out.push(abs ? p : base ? +(((p - base) / base) * 100).toFixed(3) : 0);
  }
  return out;
}

// Share of steps that went up when the window is cut into `steps` buckets (flat = half).
export function consistency(history, now, windowMs, steps) {
  const s = sampleSeries(history, now - windowMs, now, steps + 1);
  let up = 0;
  for (let i = 0; i < steps; i++) up += s[i + 1] > s[i] ? 1 : s[i + 1] === s[i] ? 0.5 : 0;
  return up / steps;
}

// How far (%) the price sits below its high inside the window.
export function pullback(history, now, windowMs) {
  let hi = 0;
  for (const h of history) if (h.t >= now - windowMs && h.p > hi) hi = h.p;
  const last = history[history.length - 1].p;
  return hi ? ((hi - last) / hi) * 100 : 0;
}

// RSI over `steps` equal buckets of the window (12 x 5 min for the 1h window).
export function rsi(history, now, windowMs, steps) {
  const s = sampleSeries(history, now - windowMs, now, steps + 1, true);
  let gain = 0, loss = 0;
  for (let i = 0; i < steps; i++) {
    const d = s[i + 1] - s[i];
    if (d > 0) gain += d;
    else loss -= d;
  }
  return loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
}

// BTC's change over the window, or null if its history is too short.
export function btcChange(history, now, windowMs) {
  if (!history || history.length < 2) return null;
  const w = windowChange(history, now, windowMs);
  return w.spanMs >= windowMs * 0.9 ? w.change : null;
}

// ctx = { btc } market-wide context shared by every row.
export function computeRow(symbol, b, now, p, ctx = {}) {
  const h = b.history;
  const last = h[h.length - 1];
  const { change, spanMs } = windowChange(h, now, p.windowMs);
  const row = {
    symbol,
    price: last.p,
    change,
    spanMs,
    volume24h: b.q,
    open24: b.o,
    high24: b.h,
    low24: b.l,
    change24: b.o ? ((last.p - b.o) / b.o) * 100 : null,
    consistency: consistency(h, now, p.windowMs, p.steps),
    pullback: pullback(h, now, p.windowMs),
    rsi: rsi(h, now, p.windowMs, p.steps),
    relVol: b.v1h != null && b.q ? b.v1h / (b.q / 24) : null, // last-hour volume / average hourly volume
    spreadPct: b.spread ?? null, // live only
    btc: ctx.btc ?? null,
    x: {},
  };
  for (const m of WINDOWS) {
    const r = windowChange(h, now, m * 60_000);
    row['c' + m] = r.spanMs >= m * 60_000 * 0.9 ? r.change : null; // null until enough history
  }
  row.prob = p.useModel && model ? predict(row, model) : null; // after c5/c15 are set (they are model inputs)
  row.ext = extension(change / p.scale);
  row.quality = quality(row, p);
  for (const [k, fn] of Object.entries(customMetrics)) row.x[k] = fn(h, row);
  return row;
}