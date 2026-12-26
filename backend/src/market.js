import { shared } from './config.js';
import { load, save } from './store.js';
import { learnStatus } from './learner.js';
import { modelInfo } from './model.js';
import { btcChange, computeRow, customMetrics, sampleSeries, strategies } from './metrics.js';

const isPair = (s) => /^[A-Z0-9]+USDT$/.test(s); // USDT pairs only, no dated futures (BTCUSDT_2412..)

// One market = one Binance feed (spot or futures) with its own history, rules and alerts.
export function createMarket(p, books = new Map()) {
  // `books` can be shared: the 15m and 1h views read the same price history
  // symbol -> { history:[{t,p}], q, o, h, l }
  const alerts = [];
  const lastAlert = new Map();
  const pending = new Map(); // live signals being tracked: symbol -> { t, entry, prob }
  const lastSignal = new Map();
  const resolved = []; // newest first, the live scorecard
  let connected = false;

  // Scorecard survives restarts: reload on boot, save whenever a signal opens or closes.
  const KEY = `scorecard:${p.name}`;
  const persist = () => save(KEY, { resolved, pending: [...pending.values()] });
  const restore = async () => {
    const d = await load(KEY);
    if (!d) return;
    resolved.push(...(d.resolved ?? []));
    for (const sg of d.pending ?? []) (pending.set(sg.symbol, sg), lastSignal.set(sg.symbol, sg.t));
    console.log(p.name, `scorecard restored: ${resolved.length} done, ${pending.size} open`);
  };

  const book = (s) => {
    let b = books.get(s);
    if (!b) books.set(s, (b = { history: [], q: 0, o: 0, h: 0, l: 0, v1h: null, spread: null }));
    return b;
  };

  // History from REST goes BEFORE whatever live ticks already arrived.
  const prepend = (b, pts) => {
    const first = b.history[0]?.t ?? Infinity;
    b.history = pts.filter((x) => x.t < first).concat(b.history);
  };

  function onTicks(arr) {
    const now = Date.now();
    for (const x of arr) {
      if (!isPair(x.s)) continue;
      const b = book(x.s);
      b.q = +x.q; // 24h rolling quote volume
      b.o = +x.o;
      b.h = +x.h;
      b.l = +x.l;
      const last = b.history[b.history.length - 1];
      if (!last || now - last.t >= p.sampleMs) b.history.push({ t: now, p: +x.c });
      else last.p = +x.c;
      while (b.history[0].t < now - p.historyMs) b.history.shift();
    }
  }

  // Backfill ~1h (spot) / ~15m (futures) of 1m candles so the dashboard works right after a (re)start.
  async function seed() {
    try {
      const get = async (url) => {
        const r = await fetch(url);
        if (!r.ok) throw new Error(`${r.status} ${url}`);
        return r.json();
      };
      const syms = (await get(`${p.rest}/ticker/24hr`)).filter((t) => isPair(t.symbol) && +t.quoteVolume >= p.minVolume);
      const limit = Math.ceil(p.historyMs / 60_000) + 1;
      const now = Date.now();
      let i = 0;
      const worker = async () => {
        while (i < syms.length) {
          const t = syms[i++];
          try {
            const k = await get(`${p.rest}/klines?symbol=${t.symbol}&interval=1m&limit=${limit}`);
            const b = book(t.symbol);
            if (!b.q) Object.assign(b, { q: +t.quoteVolume, o: +t.openPrice, h: +t.highPrice, l: +t.lowPrice });
            prepend(b, k.map((c) => ({ t: Math.min(c[6], now), p: +c[4] })));
          } catch (e) {
            console.error(p.name, 'seed', t.symbol, e.message);
          }
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker));
      console.log(p.name, 'seeded', syms.length, 'symbols');
    } catch (e) {
      console.error(p.name, 'seed failed (will warm up live):', e.message);
    }
  }

  const getJson = async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${r.status} ${url.slice(0, 80)}`);
    return r.json();
  };

  // Last-hour quote volume per coin (rolling 1h window) -> relative volume = vol1h / (24h volume / 24). Every 5 min.
  async function refreshVol() {
    try {
      const syms = [...books].filter(([, b]) => b.q >= p.minVolume).map(([s]) => s);
      for (let i = 0; i < syms.length; i += 100) {
        const chunk = encodeURIComponent(JSON.stringify(syms.slice(i, i + 100)));
        for (const x of await getJson(`${p.rest}/ticker?symbols=${chunk}&windowSize=1h&type=MINI`)) {
          const b = books.get(x.symbol);
          if (b) b.v1h = +x.quoteVolume;
        }
      }
    } catch (e) {
      console.error(p.name, 'volume refresh failed:', e.message);
    }
  }

  // Best bid/ask for every coin in one call -> spread %. Every 15 s.
  async function refreshSpread() {
    try {
      for (const x of await getJson(`${p.rest}/ticker/bookTicker`)) {
        const b = books.get(x.symbol);
        const bid = +x.bidPrice, ask = +x.askPrice;
        if (b) b.spread = bid > 0 && ask > 0 ? ((ask - bid) / ((ask + bid) / 2)) * 100 : null;
      }
    } catch (e) {
      console.error(p.name, 'spread refresh failed:', e.message);
    }
  }

  let refreshing = false;
  function startRefreshers() {
    if (refreshing) return;
    refreshing = true;
    refreshVol();
    refreshSpread();
    setInterval(refreshVol, 5 * 60_000);
    setInterval(refreshSpread, 15_000);
  }

  function telegram(a) {
    if (!shared.telegramToken || !shared.telegramChat) return;
    const text = `${p.label} ${a.change > 0 ? '🚀' : '🔻'} ${a.symbol} +${a.change.toFixed(2)}% in ${p.windowMs / 60000}m @ ${a.price}`;
    fetch(`https://api.telegram.org/bot${shared.telegramToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: shared.telegramChat, text }),
    }).catch((e) => console.error('telegram:', e.message));
  }

  function snapshot() {
    const now = Date.now();
    const strat = strategies[p.strategy];
    const rows = [];
    let maxSpan = 0;
    const btc = btcChange(books.get('BTCUSDT')?.history, now, p.windowMs); // market direction, same for every coin
    for (const [symbol, b] of books) {
      if (b.history.length < 2 || b.q < p.minVolume) continue;
      const r = computeRow(symbol, b, now, p, { btc });
      maxSpan = Math.max(maxSpan, r.spanMs);
      if (r.spanMs < p.windowMs * 0.9) continue; // not enough history yet
      r.qualified = strat.qualify(r, p);
      r.score = strat.score(r);
      r.why = r.qualified ? [] : strat.why(r, p); // why a watchlist coin is not a signal
      rows.push(r);
    }

    // Winners only: qualified first, then best of the rest (shown dimmed as a watchlist).
    const winners = rows.filter((r) => r.change > 0).sort((a, b) => b.qualified - a.qualified || b.score - a.score);
    const board = winners.slice(0, 10);
    const boardQ = [...winners].sort((a, b) => b.quality.score - a.quality.score).slice(0, 10); // same winners, ranked by Momentum Quality Score
    for (const r of new Set([...board, ...boardQ])) r.spark = sampleSeries(books.get(r.symbol).history, now - p.windowMs, now, 30, true);
    const top = board.slice(0, 5);
    const series = {};
    for (const r of top) series[r.symbol] = sampleSeries(books.get(r.symbol).history, now - p.windowMs, now, 40);

    for (const r of winners) {
      if (!r.qualified || r.change < p.alertPct || now - (lastAlert.get(r.symbol) ?? 0) < p.cooldownMs) continue;
      lastAlert.set(r.symbol, now);
      const a = { id: `${r.symbol}-${now}`, t: now, symbol: r.symbol, change: r.change, price: r.price, volume24h: r.volume24h };
      alerts.unshift(a);
      alerts.length = Math.min(alerts.length, shared.maxAlerts);
      telegram(a);
    }

    // Live scorecard: track the best new signals exactly like the backtest trade, and score them for real.
    for (const r of winners.filter((r) => r.qualified && !pending.has(r.symbol) && now - (lastSignal.get(r.symbol) ?? 0) >= p.horizonMs).slice(0, p.trackMax)) {
      pending.set(r.symbol, { symbol: r.symbol, t: now, entry: r.price, prob: r.prob, q: r.quality.score, chg: r.change });
      lastSignal.set(r.symbol, now);
      persist();
    }
    for (const [sym, sg] of pending) {
      const h = books.get(sym)?.history;
      const ret = h?.length ? (h[h.length - 1].p / sg.entry - 1) * 100 : 0;
      const how = ret <= -p.stop ? 'stop' : ret >= p.target ? 'target' : now - sg.t >= p.horizonMs ? 'timeout' : null;
      if (!how) continue;
      const out = how === 'stop' ? -p.stop : how === 'target' ? p.target : ret;
      pending.delete(sym);
      resolved.unshift({ ...sg, how, out, net: out - p.cost, tEnd: now });
      resolved.length = Math.min(resolved.length, 200);
      persist();
    }
    const pct = (k) => (resolved.length ? resolved.filter((x) => x.how === k).length / resolved.length : 0);
    const bucket = (lo, hi) => {
      const xs = resolved.filter((x) => x.q >= lo && x.q < hi);
      return { n: xs.length, net: xs.length ? xs.reduce((a, x) => a + x.net, 0) / xs.length : 0 };
    };
    const mean = resolved.length ? resolved.reduce((a, x) => a + x.net, 0) / resolved.length : 0;
    const sd = resolved.length > 1 ? Math.sqrt(resolved.reduce((a, x) => a + (x.net - mean) ** 2, 0) / (resolved.length - 1)) : 0;
    const scorecard = {
      minTrades: p.minTrades,
      se: resolved.length > 1 ? sd / Math.sqrt(resolved.length) : null, // standard error of the average net return
      byQuality: { strong: bucket(p.qStrong, 101), watch: bucket(p.qWatch, p.qStrong), ignore: bucket(-1, p.qWatch) },
      n: resolved.length,
      pending: pending.size,
      target: pct('target'),
      stop: pct('stop'),
      timeout: pct('timeout'),
      net: resolved.length ? resolved.reduce((a, x) => a + x.net, 0) / resolved.length : 0,
      recent: resolved.slice(0, 6),
    };

    const up = rows.filter((r) => r.change > 0).length;
    return {
      type: 'snapshot',
      mode: p.name,
      t: now,
      connected,
      warm: Math.min(1, maxSpan / p.windowMs),
      config: {
        label: p.label,
        windowMin: p.windowMs / 60000,
        minChange: p.minChange,
        minConsistency: p.minConsistency,
        alertPct: p.alertPct,
        minVolume: p.minVolume,
        maxRsi: p.maxRsi,
        minRelVol: p.minRelVol,
        btcFloor: p.btcFloor,
        maxSpread: p.maxSpread,
        qStrong: p.qStrong,
        qWatch: p.qWatch,
        customKeys: Object.keys(customMetrics),
        model: p.useModel ? modelInfo : { enabled: false },
        learn: p.useModel ? learnStatus : { enabled: false },
        trade: { target: p.target, stop: p.stop, cost: p.cost, horizonMin: p.horizonMin },
        trendMin: p.trendMin,
        confirmMin: p.confirmMin,
        scale: p.scale,
      },
      market: {
        count: rows.length,
        up,
        qualified: rows.filter((r) => r.qualified).length,
        btc,
        relVolKnown: rows.filter((r) => r.relVol != null).length,
        spreadKnown: rows.filter((r) => r.spreadPct != null).length,
        avg: rows.length ? rows.reduce((s, r) => s + r.change, 0) / rows.length : 0,
      },
      top,
      board,
      boardQ,
      series,
      alerts,
      scorecard,
    };
  }

  return { p, books, onTicks, seed, startRefreshers, snapshot, restore, setConnected: (v) => (connected = v), book, prepend };
}