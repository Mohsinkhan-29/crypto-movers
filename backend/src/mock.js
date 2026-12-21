JavaScript
Mock
import { profiles, shared } from './config.js';
// Dev-only fake market (MOCK=1) so the UI works without Binance.
export function startMock(m) {
  const { p } = m;
  const coins = 'BTC ETH SOL BNB XRP DOGE ADA AVAX LINK DOT LTC ATOM NEAR APT ARB OP INJ SUI PEPE TIA SEI FET RNDR AAVE UNI FIL ICP TON TRX HBAR'.split(' ');
  const winners = p.name === 'spot' ? 7 : 5;
  const sym = coins.map((c, i) => ({
    s: c + 'USDT',
    px: 1 + Math.random() * 400,
    // per-minute drift: a few steady climbers, the rest noise around zero
    drift: i < winners ? (p.name === 'spot' ? 0.0003 + Math.random() * 0.0004 : 0.002 + Math.random() * 0.003) : (Math.random() - 0.5) * 0.0004,
    q: 3e7 + Math.random() * 3e8,
  }));
  const open = Object.fromEntries(sym.map((x) => [x.s, x.px]));
  const noise = p.name === 'spot' ? 0.0006 : 0.0012;
  const step = (x, dtMin) => (x.px *= 1 + x.drift * dtMin + (Math.random() - 0.5) * noise * Math.sqrt(dtMin));
 
  // backfill history at 1m resolution, ending now
  const now = Date.now();
  const n = Math.ceil(p.historyMs / 60_000);
  const pts = Object.fromEntries(sym.map((x) => [x.s, []]));
  for (let k = n; k >= 0; k--)
    for (const x of sym) {
      step(x, 1);
      pts[x.s].push({ t: now - k * 60_000, p: x.px });
    }
  for (const x of sym) {
    const b = m.book(x.s);
    Object.assign(b, { q: x.q, o: open[x.s], h: x.px * 1.05, l: x.px * 0.9, v1h: (x.q / 24) * (0.7 + Math.random() * 1.8), spread: 0.01 + Math.random() * 0.12 });
    m.prepend(b, pts[x.s]);
  }
 
  m.setConnected(true);
  setInterval(() => m.onTicks(sym.map((x) => (step(x, 1 / 60), { s: x.s, c: x.px, o: open[x.s], h: x.px * 1.05, l: x.px * 0.9, q: x.q }))), 1000);
}
 