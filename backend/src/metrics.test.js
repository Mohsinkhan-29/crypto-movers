import assert from 'node:assert/strict';
import { consistency, pullback, sampleSeries, strategies, windowChange } from './metrics.js';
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

const m0 = { bias: 0, weights: new Array(7).fill(0), mean: new Array(7).fill(0), std: new Array(7).fill(1) };
assert.equal(predict({ change: 1, consistency: 1, pullback: 0, volume24h: 1e6 }, m0), 0.5);
console.log('model ok');
