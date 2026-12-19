// Replays the SPOT rules from src/metrics.js on past Binance 5m candles and measures what
// buying the picks and selling 24h later would have returned AFTER costs.
//
//   node backtest/backtest.js [--days 60] [--top 60] [--horizon 1] [--target 1.5] [--stop 1] [--step 1] [--topn 3] [--cost 0.3] [--synthetic]
//
// --days  history length        --top   universe = N most liquid USDT pairs
// --horizon hours to hold       --target/--stop exit early at +target% / -stop% (0 = no early exit)
// --step  hours between signals (default = horizon)   --topn  buy the N best-scored qualified coins each time
// --cost  round-trip fee+slippage in % (Binance fee 0.1%/side + slippage ~ 0.3)
// Same-candle target+stop hit counts as a STOP (conservative). 24h hold: --horizon 24 --target 0 --stop 0
// --synthetic  random-walk data (no network): a sanity check, a rule should show NO edge there
import { computeRow, strategies } from '../src/metrics.js';
import { profiles } from '../src/config.js';
import { DAY, FIVE, loadData, makeExit } from './data.js';

const arg = (k, d) => (process.argv.includes('--' + k) ? +process.argv[process.argv.indexOf('--' + k) + 1] : d);
const DAYS = arg('days', 60), TOP = arg('top', 60), HORIZON = arg('horizon', 1), TARGET = arg('target', 1.5), STOP = arg('stop', 1), STEP_H = arg('step', HORIZON), TOPN = arg('topn', 3), COST = arg('cost', 0.3);
const H = HORIZON * 12; // candles to hold
const synthetic = process.argv.includes('--synthetic');
const p = profiles.spot;

const stats = (xs) => {
  if (!xs.length) return 'no trades';
  const s = [...xs].sort((a, b) => a - b), m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const f = (n) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
  return `n=${xs.length}  mean ${f(m)}  median ${f(s[s.length >> 1])}  win ${Math.round((xs.filter((x) => x > 0).length / xs.length) * 100)}%  worst ${f(s[0])}  best ${f(s[s.length - 1])}`;
};

const exit = makeExit({ H, TARGET, STOP });

const data = await loadData({ days: DAYS, top: TOP, synthetic, edge: process.argv.includes('--edge') });
const syms = Object.keys(data);
const ref = data[syms[0]];
const idxOf = Object.fromEntries(syms.map((s) => [s, new Map(data[s].map((c, i) => [c[0], i]))]));
const trades = []; // { T, net, excess }
const baseline = [];
let signals = 0, decisions = 0;

for (let i = DAY; i + H < ref.length; i += STEP_H * 12) {
  const T = ref[i][0], now = ref[i][4], cands = [], universe = [];
  for (const s of syms) {
    const k = data[s], j = idxOf[s].get(T);
    if (j == null || j < DAY || j + H >= k.length || k[j + H][4] - k[j][4] !== H * FIVE) continue;
    const ret = (k[j + H][3] / k[j][3] - 1) * 100; // hold to the end (baseline)
    universe.push(ret);
    const q = k.slice(j - DAY + 1, j + 1).reduce((a, c) => a + c[5], 0);
    if (q < p.minVolume) continue;
    const history = k.slice(j - 13, j + 1).map((c) => ({ t: c[4], p: c[3] }));
    const row = computeRow(s, { history, q, o: k[j - DAY][3], h: 0, l: 0 }, now, p);
    if (row.change > 0 && row.spanMs >= p.windowMs * 0.9 && strategies.spot.qualify(row, p)) cands.push({ ...exit(k, j), ret, score: strategies.spot.score(row) });
  }
  if (!universe.length) continue;
  decisions++;
  const base = universe.reduce((a, b) => a + b, 0) / universe.length;
  baseline.push(base - COST);
  for (const c of cands.sort((a, b) => b.score - a.score).slice(0, TOPN)) {
    signals++;
    trades.push({ i, net: c.out - COST, excess: c.ret - base, how: c.how });
  }
}

const half = Math.floor(ref.length / 2);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
console.log(`\n${synthetic ? 'SYNTHETIC random-walk data' : 'Real Binance data'} · ${syms.length} coins · ${DAYS}d · hold ${HORIZON}h · target +${TARGET}% / stop -${STOP}% · cost ${COST}% · top ${TOPN} every ${STEP_H}h`);
console.log(`decisions ${decisions}, with a qualifying coin: ${new Set(trades.map((t) => t.i)).size}, trades ${signals}\n`);
console.log('Strategy picks (net)   ', stats(trades.map((t) => t.net)));
console.log('  first half           ', stats(trades.filter((t) => t.i < half).map((t) => t.net)));
console.log('  second half          ', stats(trades.filter((t) => t.i >= half).map((t) => t.net)));
const hows = ['target', 'stop', 'timeout'].map((h) => `${h} ${Math.round((trades.filter((t) => t.how === h).length / (trades.length || 1)) * 100)}%`);
console.log('Exits:', hows.join('  '));
console.log('Buy every coin, hold to horizon (net)', stats(baseline));
console.log(`Edge vs universe at horizon close (gross, before costs, ignores stop/target): ${mean(trades.map((t) => t.excess)).toFixed(2)}% per trade`);
console.log('\nTrades overlap in time and come from one market period, so treat this as evidence, not proof.');
