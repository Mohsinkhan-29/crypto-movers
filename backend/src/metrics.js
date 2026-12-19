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
// The hand-written rule (also what the trainer uses as its baseline).
export const baseRule = (r, p) =>
  r.change >= p.minChange &&
  (r.c15 ?? 0) > 0 &&
  (r.c5 ?? 0) >= 0 &&
  r.consistency >= p.minConsistency &&
  r.pullback <= r.change * 0.5;

export const strategies = {
  // Spot: the rule above, and - once `npm run train` has found a model that beats it on unseen data -
  // also a learned win-probability >= threshold. Score = that probability (or the old formula).
  spot: {
    qualify: (r, p) => baseRule(r, p) && (r.prob == null || r.prob >= model.threshold),
    score: (r) => (r.prob != null ? r.prob * 100 : r.change * r.consistency - r.pullback),
  },
};
// -------------------------------------------------------------------------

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

export function computeRow(symbol, b, now, p) {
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
    x: {},
  };
  row.prob = model ? predict(row, model) : null;
  for (const m of WINDOWS) {
    const r = windowChange(h, now, m * 60_000);
    row['c' + m] = r.spanMs >= m * 60_000 * 0.9 ? r.change : null; // null until enough history
  }
  for (const [k, fn] of Object.entries(customMetrics)) row.x[k] = fn(h, row);
  return row;
}
