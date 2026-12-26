import assert from 'node:assert/strict';
import { extension, momentumFactor, quality, baseRule, btcChange, consistency, failed, pullback, rsi, sampleSeries, strategies, windowChange } from './metrics.js';
import { predict } from './model.js';
import { profiles } from './config.js';

const h = [
  { t: 0, p: 100 },
  { t: 60_000, p: 102 },
  { t: 120_000, p: 105 },
];
assert.equal(windowChange(h, 120_000, 120_000).change, 5);
assert.equal(windowChange(h, 120_000, 60_000).change, ((105 - 102) / 102) * 100);
assert.deepEqual(sampleSeries(h, 0, 120_000, 3), [0, 2, 5]);
assert.deepEqual(sampleSeries(h, 0, 120_000, 3, true), [100, 102, 105]);
assert.equal(consistency(h, 120_000, 120_000, 2), 1);
assert.equal(pullback([...h, { t: 130_000, p: 100 }], 130_000, 130_000), ((105 - 100) / 105) * 100);

const s = profiles.spot;
const good = { change: 3, c15: 1, c5: 0.2, consistency: 0.7, pullback: 0.5 };
assert.ok(strategies.spot.qualify(good, s));
assert.ok(!strategies.spot.qualify({ ...good, c5: -0.3 }, s)); // fading now
assert.ok(!strategies.spot.qualify({ ...good, pullback: 2 }, s)); // gave back too much
assert.ok(!strategies.spot.qualify({ ...good, consistency: 0.3 }, s)); // one spike
console.log('ok');

const m0 = { bias: 0, weights: new Array(10).fill(0), mean: new Array(10).fill(0), std: new Array(10).fill(1) };
assert.equal(predict({ change: 1, consistency: 1, pullback: 0, volume24h: 1e6 }, m0), 0.5);
console.log('model ok');

// new filters
const up = Array.from({ length: 13 }, (_, i) => ({ t: i * 300_000, p: 100 + i }));
assert.equal(rsi(up, 12 * 300_000, 12 * 300_000, 12), 100);
assert.equal(rsi(up.map((h) => ({ ...h, p: 200 - h.p })), 12 * 300_000, 12 * 300_000, 12), 0);
assert.ok(Math.abs(btcChange(up, 12 * 300_000, 12 * 300_000) - 12) < 1e-9);
assert.equal(btcChange([{ t: 0, p: 1 }], 1, 1), null);
const sp = { ...s, maxRsi: 90, minRelVol: 1.2, btcFloor: -0.5, maxSpread: 0.1 };
assert.ok(strategies.spot.qualify({ ...good, rsi: 70, relVol: 2, btc: 0.2, spreadPct: 0.03 }, sp));
assert.ok(!strategies.spot.qualify({ ...good, rsi: 95 }, sp)); // overextended
assert.ok(!strategies.spot.qualify({ ...good, relVol: 0.8 }, sp)); // ordinary volume
assert.ok(!strategies.spot.qualify({ ...good, btc: -2 }, sp)); // market falling
assert.ok(!strategies.spot.qualify({ ...good, spreadPct: 0.4 }, sp)); // expensive to trade
assert.ok(strategies.spot.qualify({ ...good, rsi: null, relVol: null, btc: null, spreadPct: null }, sp)); // unknown data never blocks
assert.deepEqual(failed({ ...good, rsi: 95, btc: -2 }, sp), ['RSI above 90', 'BTC down more than 0.5%']);
console.log('filters ok');

// exhaustion bands + quality score
assert.equal(extension(2).level, 0); assert.equal(extension(4).label, 'Investigate'); assert.equal(extension(7).level, 2);
assert.equal(extension(15).label, 'Chasing risk'); assert.equal(extension(25).label, 'Highly extended');
assert.ok(momentumFactor(5) === 1 && momentumFactor(12) < momentumFactor(5) && momentumFactor(30) < momentumFactor(12));
const qp = { ...sp, qStrong: 80, qWatch: 65 };
const best = quality({ change: 5, c15: 1.2, c5: 0.4, relVol: 3, pullback: 0, consistency: 1, btc: 1.5, spreadPct: 0, volume24h: 2e8 }, qp);
assert.equal(best.score, 100); assert.equal(best.label, 'Strong candidate');
const poor = quality({ change: 1.5, c15: 0, c5: 0, relVol: 1, pullback: 1, consistency: 0.5, btc: -0.5, spreadPct: 0.1, volume24h: 2e6 }, qp);
assert.ok(poor.score < 10 && poor.label === 'Ignore');
assert.ok(quality({ change: 25, c15: 1.2, c5: 0.4, relVol: 3, pullback: 0, consistency: 1, btc: 1.5, spreadPct: 0, volume24h: 2e8 }, qp).score < best.score); // extended = lower
console.log('quality ok');

// 15-minute view: same engine, shorter windows (rising on 5m, not falling on 1m), scaled quality and warning bands
const s15 = { ...profiles.spot15, maxRsi: 95, minRelVol: 1.2, btcFloor: -0.3, maxSpread: 0.1 };
const g15 = { change: 1, c5: 0.3, c1: 0.05, consistency: 0.7, pullback: 0.2 };
assert.ok(strategies.spot.qualify(g15, s15));
assert.ok(!strategies.spot.qualify({ ...g15, change: 0.5 }, s15)); // below the 0.8% bar
assert.ok(!strategies.spot.qualify({ ...g15, c1: -0.1 }, s15)); // ticking down right now
assert.ok(!strategies.spot.qualify({ ...g15, c5: 0 }, s15)); // not rising on 5m
assert.deepEqual(failed({ ...g15, c5: 0 }, s15), ['not rising on 5m']);
assert.equal(extension(1 / s15.scale).level, 0); assert.equal(extension(1.6 / s15.scale).level, 1); // 15m bands are half the 1h ones
const q15 = quality({ change: 2.5, c5: 0.6, c1: 0.2, relVol: 3, pullback: 0, consistency: 1, btc: 0.6, spreadPct: 0, volume24h: 2e8 }, { ...s15, qStrong: 80, qWatch: 65 });
assert.equal(q15.score, 100);
assert.equal(s15.useModel, false);
console.log('15m ok');