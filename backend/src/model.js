avaScript
Model
import { profiles, shared } from './config.js';
// Learned win-probability model (trained by backtest/train.js, saved in model.json, hot-reloaded after each retrain).
import fs from 'node:fs';
 
export const FEATURES = ['change', 'c5', 'c15', 'consistency', 'pullback', 'change24', 'logVolume', 'rsi', 'logRelVol', 'btc'];
export const featuresOf = (r) => [
  r.change, r.c5 ?? 0, r.c15 ?? 0, r.consistency, r.pullback, r.change24 ?? 0, Math.log10(r.volume24h + 1),
  r.rsi ?? 50, Math.log(Math.max(r.relVol ?? 1, 0.05)), r.btc ?? 0,
];
 
export function predict(row, m) {
  const x = featuresOf(row);
  let z = m.bias;
  for (let i = 0; i < x.length; i++) z += m.weights[i] * ((x[i] - m.mean[i]) / m.std[i]);
  return 1 / (1 + Math.exp(-z));
}
 
export let model = null; // null = plain rules. `export let` is a live binding: importers see reloads.
export const modelInfo = { enabled: false };
export function reloadModel() {
  let m = { enabled: false };
  try { m = JSON.parse(fs.readFileSync(new URL('./model.json', import.meta.url))); } catch {}
  if (m.enabled && m.weights?.length !== FEATURES.length) m = { enabled: false, note: 'feature set changed, retraining' };
  model = m.enabled ? m : null;
  for (const k of Object.keys(modelInfo)) delete modelInfo[k];
  Object.assign(modelInfo, { enabled: !!model, threshold: model?.threshold, trainedAt: m.trainedAt, samples: model?.samples, test: model?.test, note: m.note });
}
reloadModel();
 