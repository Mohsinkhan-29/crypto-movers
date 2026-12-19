// Runs backtest/train.js on a schedule (child process, so the live feed never stalls), then hot-reloads model.json.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { profiles, shared } from './config.js';
import { reloadModel } from './model.js';

export const learnStatus = { enabled: shared.learn, running: false, lastRun: null, lastVerdict: null, lastError: null, nextRun: null, runs: 0 };
const cwd = fileURLToPath(new URL('..', import.meta.url));
const train = fileURLToPath(new URL('../backtest/train.js', import.meta.url));

export function runLearner() {
  if (learnStatus.running) return;
  const p = profiles.spot;
  const args = [train, '--days', shared.learnDays, '--top', shared.learnTop, '--horizon', p.horizonMs / 3_600_000, '--target', p.target, '--stop', p.stop, '--cost', p.cost, ...shared.learnArgs.split(' ').filter(Boolean)];
  learnStatus.running = true;
  let out = '', err = '';
  const c = spawn(process.execPath, args, { cwd });
  c.stdout.on('data', (d) => (out += d));
  c.stderr.on('data', (d) => (err += d));
  c.on('close', (code) => {
    learnStatus.running = false;
    learnStatus.lastRun = Date.now();
    learnStatus.runs++;
    if (code === 0) {
      reloadModel();
      learnStatus.lastVerdict = (out.match(/VERDICT: (.*)/) || [])[1] ?? 'finished';
      learnStatus.lastError = null;
    } else learnStatus.lastError = (err.trim().split('\n').pop() || `exit ${code}`).slice(0, 200);
    console.log('learner:', learnStatus.lastError ?? learnStatus.lastVerdict);
  });
}

export function startLearner() {
  if (!shared.learn) return;
  const tick = () => {
    runLearner();
    learnStatus.nextRun = Date.now() + shared.learnEveryMs;
  };
  learnStatus.nextRun = Date.now() + shared.learnDelayMs;
  setTimeout(() => (tick(), setInterval(tick, shared.learnEveryMs)), shared.learnDelayMs);
}
