// Learns from past signals: fits a logistic regression that predicts "hits +target before -stop within
// the horizon", using walk-forward validation so it is judged only on data it never trained on.
//
//   npm run train -- [--days 90] [--top 60] [--horizon 1] [--target 1.5] [--stop 1] [--cost 0.3] [--synthetic [--edge]]
//
// Time is cut 60% train / 20% validation (picks the probability threshold) / 20% TEST (final judge).
// The model is switched on (model.json enabled:true) ONLY if, on TEST, rule + model has a positive net return,
// beats the plain rule, and has enough trades. Otherwise the app keeps using the plain rule.
// Re-run it every week or two on fresh data: that is the "self-learning" loop.
import fs from 'node:fs';
import { profiles } from '../src/config.js';
import { baseRule } from '../src/metrics.js';
import { FEATURES, featuresOf } from '../src/model.js';
import { btcAt, loadData, makeExit, rowAt } from './data.js';

const arg = (k, d) => (process.argv.includes('--' + k) ? +process.argv[process.argv.indexOf('--' + k) + 1] : d);
const DAYS = arg('days', 90), TOP = arg('top', 60), HORIZON = arg('horizon', 1), TARGET = arg('target', 1.5), STOP = arg('stop', 1), COST = arg('cost', 0.3);
const synthetic = process.argv.includes('--synthetic');
const p = profiles.spot;
const H = HORIZON * 12, STEP = 6, DAYC = 288, MIN_TEST = 30;
const exit = makeExit({ H, TARGET, STOP });

// ---- 1. build the dataset: every (time, coin) that is a winner over the last hour ----
const data = await loadData({ days: DAYS, top: TOP, synthetic, edge: process.argv.includes('--edge') });
const syms = Object.keys(data), ref = data[syms[0]];
const idxOf = Object.fromEntries(syms.map((s) => [s, new Map(data[s].map((c, i) => [c[0], i]))]));
const samples = [];
for (let i = DAYC; i + H < ref.length; i += STEP) {
  const btc = btcAt(data, idxOf, ref[i][0], p);
  for (const s of syms) {
    const k = data[s], j = idxOf[s].get(ref[i][0]);
    if (j == null || j < DAYC || j + H >= k.length || k[j + H][4] - k[j][4] !== H * 300_000) continue;
    const row = rowAt(s, k, j, p, btc);
    if (!row || row.change <= 0 || row.spanMs < p.windowMs * 0.9) continue;
    const { out, how } = exit(k, j);
    samples.push({
      i, x: featuresOf(row), y: how === 'target' ? 1 : 0, net: out - COST,
      rule: baseRule(row, p), // momentum + RSI + relative volume + BTC filters (spread is live-only)
      qs: row.quality.score, // Momentum Quality Score
      chg: row.change,
      mom: row.change >= p.minChange, // momentum alone, no extra filters
      fwd: (k[j + H][3] / k[j][3] - 1) * 100, // plain next-hour return, no stop/target
    });
  }
}

// ---- 2. chronological split (purge one horizon at each boundary) ----
const cut1 = Math.floor(ref.length * 0.6), cut2 = Math.floor(ref.length * 0.8);
const train = samples.filter((s) => s.i < cut1 - H);
const val = samples.filter((s) => s.i >= cut1 && s.i < cut2 - H);
const test = samples.filter((s) => s.i >= cut2);
console.log(`${synthetic ? 'SYNTHETIC' : 'Real'} data · ${syms.length} coins · ${DAYS}d · samples ${samples.length} (train ${train.length} / val ${val.length} / test ${test.length})`);
if (train.length < 500 || val.length < 100) throw new Error('Not enough data: use more --days or --top');

// ---- 3. fit logistic regression on standardized features ----
const nf = FEATURES.length;
const mean = FEATURES.map((_, f) => train.reduce((a, s) => a + s.x[f], 0) / train.length);
const std = FEATURES.map((_, f) => Math.sqrt(train.reduce((a, s) => a + (s.x[f] - mean[f]) ** 2, 0) / train.length) || 1);
const z = (s) => s.x.map((v, f) => (v - mean[f]) / std[f]);
const sig = (v) => 1 / (1 + Math.exp(-v));
const Z = train.map(z);
let w = new Array(nf).fill(0), b = Math.log(train.reduce((a, s) => a + s.y, 0) / train.length / (1 - train.reduce((a, s) => a + s.y, 0) / train.length));
for (let e = 0; e < 400; e++) {
  const g = new Array(nf).fill(0);
  let gb = 0;
  for (let n = 0; n < train.length; n++) {
    const err = sig(b + Z[n].reduce((a, v, f) => a + v * w[f], 0)) - train[n].y;
    gb += err;
    for (let f = 0; f < nf; f++) g[f] += err * Z[n][f];
  }
  b -= (0.2 * gb) / train.length;
  for (let f = 0; f < nf; f++) w[f] -= 0.2 * (g[f] / train.length + 0.01 * w[f]); // small L2 penalty vs overfitting
}
const prob = (s) => sig(b + z(s).reduce((a, v, f) => a + v * w[f], 0));
for (const s of samples) s.prob = prob(s);

// ---- 4. choose the threshold on validation, judge on test ----
const ev = (rows) => ({
  n: rows.length,
  win: rows.length ? rows.reduce((a, s) => a + s.y, 0) / rows.length : 0,
  net: rows.length ? rows.reduce((a, s) => a + s.net, 0) / rows.length : 0,
});
const gate = (rows, t) => rows.filter((s) => s.rule && s.prob >= t);
let best = null;
for (let t = 0.2; t <= 0.9; t += 0.02) {
  const r = ev(gate(val, t));
  if (r.n >= 20 && (!best || r.net > best.net)) best = { t: +t.toFixed(2), ...r };
}
const f = (n) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
const show = (name, r) => console.log(`  ${name.padEnd(28)} n=${String(r.n).padEnd(6)} hit target ${Math.round(r.win * 100)}%   mean net ${r.n ? f(r.net) : '-'}`);
console.log(`\nBreak-even hit rate for +${TARGET}% / -${STOP}% with ${COST}% costs is about ${Math.round(((STOP + COST) / (TARGET + STOP)) * 100)}%\n`);
console.log('VALIDATION'); show('all winners', ev(val)); show('plain rule', ev(val.filter((s) => s.rule)));
const tEv = { all: ev(test), rule: ev(test.filter((s) => s.rule)), model: best ? ev(gate(test, best.t)) : { n: 0, win: 0, net: 0 } };
console.log('TEST (never seen in training)'); show('all winners', tEv.all);
show('momentum only (no filters)', ev(test.filter((s) => s.mom)));
show('plain rule (+RSI/vol/BTC)', tEv.rule);
if (best) show(`rule + model (p >= ${best.t})`, tEv.model);
const avg = (rows) => (rows.length ? rows.reduce((a, s) => a + s.fwd, 0) / rows.length : 0);
const fm = avg(test.filter((s) => s.mom)), fr = avg(test.filter((s) => s.rule));
console.log(`\nContinuation check (TEST): coins up >= ${p.minChange}% in the last hour averaged ${f(fm)} over the NEXT hour (before costs) -> ${fm > 0 ? 'momentum continues' : 'they tend to reverse'}; with all filters ${f(fr)}.`);
// Fixed (not fitted) weights and bands, so using ALL data is fair here.
const row3 = (lab, rows) => console.log(`  ${lab.padEnd(22)} n=${String(rows.length).padEnd(6)} hit target ${Math.round(ev(rows).win * 100)}%   mean net ${rows.length ? f(ev(rows).net) : '-'}   next-hour move ${rows.length ? f(avg(rows)) : '-'}`);
console.log('\nMomentum Quality Score buckets (all data):');
row3(`Strong candidate >= ${p.qStrong}`, samples.filter((s) => s.qs >= p.qStrong));
row3(`Watch ${p.qWatch}-${p.qStrong - 1}`, samples.filter((s) => s.qs >= p.qWatch && s.qs < p.qStrong));
row3(`Ignore < ${p.qWatch}`, samples.filter((s) => s.qs < p.qWatch));
console.log('Exhaustion bands, by 1h gain (all data):');
for (const [lab, a, b] of [['up 3-5%', 3, 5], ['up 5-10%', 5, 10], ['up 10-20%', 10, 20], ['up > 20%', 20, 1e9]]) row3(lab, samples.filter((s) => s.chg >= a && s.chg < b));
console.log('\nWhat it learned (standardized weights, + = raises win chance):');
FEATURES.forEach((n, i) => console.log(`  ${n.padEnd(12)} ${w[i] >= 0 ? '+' : ''}${w[i].toFixed(3)}`));

const adopt = !!best && tEv.model.n >= MIN_TEST && tEv.model.net > 0 && tEv.model.net > tEv.rule.net;
console.log(`\nVERDICT: ${adopt ? 'model beats the plain rule on unseen data → ENABLED' : 'no reliable edge on unseen data → model stays OFF, app keeps the plain rule'}`);
if (synthetic) console.log('(synthetic run: model.json not written)');
else {
  const out = adopt
    ? { enabled: true, trainedAt: new Date().toISOString(), samples: train.length, threshold: best.t, features: FEATURES, mean, std, weights: w, bias: b, setup: { horizon: HORIZON, target: TARGET, stop: STOP, cost: COST }, test: { n: tEv.model.n, win: tEv.model.win, net: tEv.model.net, ruleWin: tEv.rule.win, ruleNet: tEv.rule.net } }
    : { enabled: false, trainedAt: new Date().toISOString(), note: 'last training found no edge on unseen data' };
  fs.writeFileSync(new URL('../src/model.json', import.meta.url), JSON.stringify(out, null, 1));
  console.log('saved src/model.json');
}