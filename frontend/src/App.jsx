import { useEffect, useState } from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';

// Set VITE_WS_URL in Vercel, or edit the second URL to your Render service (wss://<name>.onrender.com).
const WS_URL = import.meta.env.VITE_WS_URL || (location.hostname === 'localhost' ? 'ws://localhost:8080' : 'wss://crypto-movers-api.onrender.com');
const LINES = ['#4e9bff', '#ffb000', '#c77dff', '#2fd4c0', '#ff7a90']; // fixed order = top-5 slot
const GRID = 'var(--line)';
const AXIS = { fill: 'var(--mute)', fontSize: 12 };

const name = (s) => s.replace(/USDT$/, '');
const pct = (n) => (n == null ? '–' : `${n >= 0.005 ? '▲ +' : n <= -0.005 ? '▼ ' : ''}${Math.abs(n) < 0.005 ? '0.00' : n.toFixed(2)}%`);
const cls = (n) => (n >= 0.005 ? 'up' : n <= -0.005 ? 'down' : '');
const usd = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n.toLocaleString());
const price = (p) => (p >= 1000 ? p.toLocaleString(undefined, { maximumFractionDigits: 2 }) : p >= 1 ? p.toFixed(3) : p.toPrecision(4));

// Table columns (spot only). c = server config (thresholds used to colour the filter columns).
const cols = (c) => [
  ['Price', (r) => `$${price(r.price)}`],
  ['Quality', (r) => <span className={`qchip ${qcls(r.quality.label)}`} title={`${r.quality.label}: ` + parts(c).map(([k, n]) => `${n} ${r.quality.parts[k]}`).join(' · ')}>{Math.round(r.quality.score)}</span>],
  [`${c.windowMin}m`, (r) => <span className={cls(r.change)}>{pct(r.change)}</span>],
  ['Ext', (r) => (r.ext.level ? <span className={`ext e${r.ext.level}`} title={r.ext.label}>{EXT[r.ext.level]}</span> : '–')],
  [`${c.trendMin}m`, (r) => <span className={cls(r['c' + c.trendMin])}>{pct(r['c' + c.trendMin])}</span>],
  [`${c.confirmMin}m`, (r) => <span className={cls(r['c' + c.confirmMin])}>{pct(r['c' + c.confirmMin])}</span>],
  ['RSI', (r) => (r.rsi == null ? '–' : <span className={r.rsi > c.maxRsi ? 'down' : ''}>{r.rsi.toFixed(0)}</span>)],
  ['Rel vol', (r) => (r.relVol == null ? '–' : <span className={r.relVol >= c.minRelVol ? 'up' : ''}>{r.relVol.toFixed(1)}×</span>)],
  ['Spread', (r) => (r.spreadPct == null ? '–' : <span className={r.spreadPct > c.maxSpread ? 'down' : ''}>{r.spreadPct.toFixed(3)}%</span>)],
  ['Trend', (r) => `${Math.round(r.consistency * 100)}% up`],
  ['Pullback', (r) => `${r.pullback.toFixed(2)}%`],
  ['24h', (r) => <span className={cls(r.change24)}>{pct(r.change24)}</span>],
  ['24h vol', (r) => `$${usd(r.volume24h)}`],
  ['Win prob', (r) => (r.prob == null ? '–' : `${Math.round(r.prob * 100)}%`)],
  ['Score', (r, max) => (<>{r.score.toFixed(2)}<span className="bar" style={{ width: Math.max(2, (r.score / max) * 40) }} /></>)],
];
const EXT = ['', 'Investigate', 'Confirm', 'Chasing', 'Extended'];
const ext = (scale, x) => +(x * scale).toFixed(1); // exhaustion bands are defined on the 1h move
const hz = (m) => (m >= 60 ? `${m / 60}h` : `${m}m`); // 60 -> 1h, 15 -> 15m
const MODES = [['spot', 'Next 1 hour'], ['spot15', 'Next 15 min']]; // exhaustion warning bands (warnings only)
const qcls = (l) => (l === 'Strong candidate' ? 'qs' : l === 'Watch' ? 'qw' : 'qi');
const parts = (c) => [['momentum', `${c.windowMin}m momentum`, 20], ['trend15', `${c.trendMin}m trend`, 20], ['confirm5', `${c.confirmMin}m confirmation`, 15], ['relVol', 'Relative volume', 15], ['pullback', 'Pullback quality', 15], ['btc', 'BTC condition', 10], ['liquidity', 'Spread / liquidity', 5]];
const strength = (r) => (!r.qualified ? 'Watch' : r.consistency >= 0.8 && r.pullback <= 0.3 && r.c5 > 0 ? 'Strong' : 'Good');

function useFeed(mode) {
  const [snap, setSnap] = useState(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    let ws, timer, dead = false;
    const open = () => {
      ws = new WebSocket(`${WS_URL}?mode=${mode}`);
      ws.onopen = () => setLive(true);
      ws.onmessage = (e) => {
        setSnap(JSON.parse(e.data));
      };
      ws.onclose = () => {
        setLive(false);
        if (!dead) timer = setTimeout(open, 2000);
      };
    };
    open();
    return () => ((dead = true), clearTimeout(timer), ws.close());
  }, [mode]);
  return { snap, live };
}

const Tip = ({ active, payload, label, unit = '%' }) =>
  active && payload?.length ? (
    <div className="tip">
      {label != null && <div>{label}</div>}
      {payload.map((p) => (
        <div key={p.dataKey} style={{ color: p.color || p.payload?.fill }}>
          {name(String(p.name))}: {typeof p.value === 'number' ? p.value.toFixed(2) : p.value}
          {unit}
        </div>
      ))}
    </div>
  ) : null;

function Spark({ data, up }) {
  const lo = Math.min(...data), hi = Math.max(...data), w = 80, h = 24;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - 2 - ((v - lo) / (hi - lo || 1)) * (h - 4)}`).join(' ');
  return (
    <svg width={w} height={h} style={{ verticalAlign: 'middle' }}>
      <polyline points={pts} fill="none" stroke={up ? 'var(--up)' : 'var(--down)'} strokeWidth="1.5" />
    </svg>
  );
}

function Plan({ r, trade }) {
  const [cap, setCap] = useState(100), [tp, setTp] = useState(trade.target), [sl, setSl] = useState(trade.stop);
  const FEE = 0.2 + (r.spreadPct ?? 0); // Binance 0.1% per side + one spread (buy at ask, sell at bid)
  const win = (cap * (tp - FEE)) / 100, loss = (cap * (sl + FEE)) / 100;
  const be = win + loss > 0 ? Math.round((loss / (win + loss)) * 100) : 100;
  const num = (set) => (e) => set(Math.max(0, +e.target.value || 0));
  return (
    <div className="card">
      <h2>{name(r.symbol)} · trade plan ({hz(trade.horizonMin)} hold)</h2>
      <div className="inputs">
        <label>Capital $<input type="number" value={cap} onChange={num(setCap)} /></label>
        <label>Target %<input type="number" step="0.1" value={tp} onChange={num(setTp)} /></label>
        <label>Stop %<input type="number" step="0.1" value={sl} onChange={num(setSl)} /></label>
      </div>
      <table>
        <tbody>
          <tr><td>Buy near</td><td>${price(r.price)}</td></tr>
          <tr><td>Sell target</td><td className="up">${price(r.price * (1 + tp / 100))}</td></tr>
          <tr><td>Stop-loss</td><td className="down">${price(r.price * (1 - sl / 100))}</td></tr>
          <tr><td>Fees + spread</td><td>{FEE.toFixed(2)}%</td></tr>
          <tr><td>Profit if target hit (after fees)</td><td className="up">+${win.toFixed(2)}</td></tr>
          <tr><td>Loss if stop hit (after fees)</td><td className="down">−${loss.toFixed(2)}</td></tr>
          <tr><td>Must win at least</td><td>{be}% of trades</td></tr>
        </tbody>
      </table>
      <div className="sub" style={{ marginTop: 8 }}>
        Set the stop-loss order when you buy. A signal is a probability, not a promise — any trade can lose. Run the backtest to see how often this rule actually hit its target.
      </div>
    </div>
  );
}

const ago = (t) => (t ? `${Math.max(1, Math.round((Date.now() - t) / 60000))}m ago` : 'not yet');

function Quality({ r, cfg }) {
  const q = r.quality;
  return (
    <div className="card">
      <h2>{name(r.symbol)} · momentum quality</h2>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <span className={`qchip big ${qcls(q.label)}`}>{Math.round(q.score)}</span>
        <b>{q.label}</b>
        <span className="sub">of 100</span>
      </div>
      {r.ext.level >= 2 && (
        <div className="warn">
          ⚠ Already up {r.change.toFixed(1)}% in {cfg.windowMin}m — <b>{r.ext.label.toLowerCase()}</b>. {r.ext.level >= 3 ? 'Chasing a coin this extended often means buying near the top.' : 'Want stronger confirmation before entering.'}
        </div>
      )}
      <div style={{ marginTop: 8 }}>
        {parts(cfg).map(([k, label, max]) => (
          <div className="part" key={k}>
            <span>{label}</span>
            <span className="track"><i style={{ width: `${(q.parts[k] / max) * 100}%` }} /></span>
            <span className="sub">{q.parts[k]}/{max}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Scorecard({ sc, cfg }) {
  const f = (n) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
  const enough = sc.n >= sc.minTrades;
  return (
    <div className="card">
      <h2>Live scorecard · real signals from this server</h2>
      <div className="sub">Completed trades: <b>{sc.n}</b> of {sc.minTrades} needed · {sc.pending} in progress</div>
      <div className="track" style={{ margin: '6px 0 10px' }}><i style={{ width: `${Math.min(100, (sc.n / sc.minTrades) * 100)}%` }} /></div>
      {!enough && <div className="warn">Too few trades to judge the strategy. Results below are noise until {sc.minTrades} trades are completed.</div>}
      {sc.n > 0 && (
        <>
          <div className="kv" style={{ gridTemplateColumns: 'repeat(4,1fr)' }}>
            <div><span>Trades</span><b>{sc.n}</b></div>
            <div><span>Target</span><b className="up">{Math.round(sc.target * 100)}%</b></div>
            <div><span>Stop</span><b className="down">{Math.round(sc.stop * 100)}%</b></div>
            <div><span>Avg net</span><b className={cls(sc.net)}>{f(sc.net)}</b></div>
          </div>
          {sc.se != null && <div className="sub">Avg net {f(sc.net)} ± {(2 * sc.se).toFixed(2)}% (≈95% range){enough && sc.net - 2 * sc.se > 0 ? ' — above zero' : ' — includes zero or below: no proven edge'}</div>}
          <div className="sub" style={{ marginTop: 6 }}>
            By quality: Strong {sc.byQuality.strong.n} trades ({sc.byQuality.strong.n ? f(sc.byQuality.strong.net) : '–'}) · Watch {sc.byQuality.watch.n} ({sc.byQuality.watch.n ? f(sc.byQuality.watch.net) : '–'}) · Ignore {sc.byQuality.ignore.n} ({sc.byQuality.ignore.n ? f(sc.byQuality.ignore.net) : '–'})
          </div>
          {sc.recent.map((r) => (
            <div className="alert" key={r.symbol + r.tEnd}>
              <span>{name(r.symbol)} <span className="sub">{r.how}{r.q != null ? ` · quality ${Math.round(r.q)}` : ''}</span></span>
              <span className={cls(r.net)}>{f(r.net)}</span>
            </div>
          ))}
        </>
      )}
      <div className="sub" style={{ marginTop: 8 }}>
        Each signal is scored like the trade plan (target +{cfg.trade.target}%, stop −{cfg.trade.stop}%, else sell after {hz(cfg.trade.horizonMin)}), net of {cfg.trade.cost}% fees and slippage. Resets if the server restarts. Signals taken at the same time are correlated, so treat even 50 trades as weak evidence.
      </div>
    </div>
  );
}

function Detail({ r, cfg }) {
  const label = { c1: '1m', c5: '5m', c15: '15m', c60: '1h' };
  const pos = r.high24 > r.low24 ? ((r.price - r.low24) / (r.high24 - r.low24)) * 100 : 50;
  return (
    <div className="card">
      <h2>{name(r.symbol)} · detail</h2>
      <div className="big">${price(r.price)}</div>
      <div className={cls(r.change24)}>{pct(r.change24)} <span className="sub">24h</span></div>
      <div className="kv">
        {[...(cfg.windowMin >= 60 ? ['c5', 'c15', 'c60'] : ['c1', 'c5', 'c15']), 'consistency'].map((k) => (
          <div key={k}>
            <span>{k === 'consistency' ? 'Trend' : label[k]}</span>
            {k === 'consistency' ? `${Math.round(r.consistency * 100)}%` : <b className={cls(r[k])}>{pct(r[k])}</b>}
          </div>
        ))}
      </div>
      <div className="sub">24h range</div>
      <div className="range"><i style={{ left: `calc(${Math.min(100, Math.max(0, pos))}% - 1px)` }} /></div>
      <div className="sub" style={{ display: 'flex', justifyContent: 'space-between' }}>
        <span>${price(r.low24)}</span><span>${price(r.high24)}</span>
      </div>
      <div className="sub" style={{ margin: '10px 0 4px' }}>Price · last {cfg.windowMin}m · 24h vol ${usd(r.volume24h)}</div>
      <ResponsiveContainer width="100%" height={110}>
        <AreaChart data={r.spark.map((v, i) => ({ i, v }))}>
          <defs>
            <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.4} />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide domain={['dataMin', 'dataMax']} />
          <Tooltip content={<Tip unit="" />} />
          <Area dataKey="v" name="Price" stroke="var(--accent)" strokeWidth={2} fill="url(#g)" isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function useMedia(q) {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const mq = matchMedia(q), f = () => setM(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, [q]);
  return m;
}

// One coin as a tap-friendly card (used instead of the table on phones).
function CoinCard({ r, sel, onSelect, columns, maxScore, stats }) {
  const stat = (h) => {
    const c = columns.find(([x]) => x === h);
    return c ? <div key={h}><span>{h}</span><b>{c[1](r, maxScore)}</b></div> : null;
  };
  return (
    <div className={`coin ${r.qualified ? '' : 'dim'} ${sel ? 'sel' : ''}`} onClick={onSelect} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onSelect()}>
      <div className="coin-top">
        <b className="sym">{name(r.symbol)}</b>
        <span className={`tag ${strength(r)}`}>{strength(r)}</span>
        {r.ext.level > 0 && <span className={`ext e${r.ext.level}`}>{EXT[r.ext.level]}</span>}
        <span className="price">${price(r.price)}</span>
      </div>
      <div className="coin-mid">
        <span className={`chg ${cls(r.change)}`}>{pct(r.change)}</span>
        <span className={`qchip ${qcls(r.quality.label)}`}>Q {Math.round(r.quality.score)}</span>
        <Spark data={r.spark} up={r.change >= 0} />
      </div>
      <div className="coin-grid">{stats.map(stat)}</div>
      {!r.qualified && r.why?.length > 0 && <div className="why">Not a signal yet: {r.why.join(' · ')}</div>}
    </div>
  );
}

export default function App() {
  const [selected, setSelected] = useState(null);
  const [sortBy, setSortBy] = useState('signal'); // 'signal' (existing order) or 'quality'
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'); } catch { return 'dark'; }
  });
  const phone = useMedia('(max-width: 700px)');
  const [mode, setMode] = useState(() => { try { const m = localStorage.getItem('mode'); return MODES.some(([k]) => k === m) ? m : 'spot'; } catch { return 'spot'; } });
  const feed = useFeed(mode);
  const live = feed.live;
  const snap = feed.snap?.mode === mode ? feed.snap : null; // never show the other view's numbers under this view's labels
  useEffect(() => { try { localStorage.setItem('mode', mode); } catch {} }, [mode]);

  useEffect(() => {
    document.documentElement.dataset.mode = 'spot';
    document.title = 'Spot Signals · Live';
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('theme', theme); } catch {}
  }, [theme]);

  const header = (
    <header>
      <div>
        <h1>Crypto Signals · <b>Spot</b></h1>
        <div className="sub hsub">
          Binance spot USDT pairs · {mode === 'spot15' ? 'next-15-minute' : 'next-hour'} momentum picks{snap && ` · 24h volume ≥ $${usd(snap.config.minVolume)}`}
        </div>
      </div>
      <div className="modes" role="tablist">
        {MODES.map(([k, label]) => <button key={k} role="tab" aria-selected={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{label}</button>)}
      </div>
      <div className="hright">
        <span className={`pill ${live && snap?.connected ? 'on' : 'off'}`}>{live && snap?.connected ? '● Live' : '○ Connecting'}</span>
        <button className="themebtn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Switch light or dark theme">{theme === 'dark' ? '☀' : '🌙'}</button>
      </div>
    </header>
  );

  if (!snap)
    return (
      <div className="wrap">
        {header}
        <div className="empty">Connecting to {WS_URL}… (free Render servers can take ~50s to wake up)</div>
      </div>
    );

  const { market, top, board, boardQ, series, alerts, config: cfg } = snap;
  const list = sortBy === 'quality' ? boardQ : board;
  const syms = Object.keys(series);
  const lineData = (series[syms[0]] || []).map((_, i) => {
    const secs = Math.round(((39 - i) / 39) * cfg.windowMin * 60);
    const row = { label: secs >= 120 ? `-${Math.round(secs / 60)}m` : `-${secs}s` };
    for (const s of syms) row[s] = series[s][i];
    return row;
  });
  const sel = [...list, ...board].find((r) => r.symbol === selected) ?? list[0];
  const maxScore = Math.max(...list.map((r) => r.score), 0.01);
  const columns = [...cols(cfg), ...cfg.customKeys.map((k) => [k, (r) => r.x[k].toFixed(2)])];
  const chartH = phone ? 220 : 290;
  const pick = (sym) => {
    setSelected(sym);
    if (phone) setTimeout(() => document.getElementById('picked')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  const dataOk = market.btc != null && market.relVolKnown > 0 && market.spreadKnown > 0;
  const paused = market.btc != null && market.btc < cfg.btcFloor;

  return (
    <div className="wrap">
      {header}

      <details className="info">
        <summary>
          How signals are picked · {dataOk ? '✓ all filters live' : '⚠ some filters waiting for data'}
          {cfg.learn?.enabled && ` · learning: ${cfg.learn.running ? 'training now' : `last trained ${ago(cfg.learn.lastRun)}`}`}
        </summary>
        <div className="rule">
          <b>Signal rules:</b> up ≥ {cfg.minChange}% in {cfg.windowMin}m · rising on {cfg.trendMin}m, not falling on {cfg.confirmMin}m · ≥ {Math.round(cfg.minConsistency * 100)}% of steps up · pullback ≤ half the gain ·
          RSI ≤ {cfg.maxRsi} · volume ≥ {cfg.minRelVol}× the usual hour · BTC not down more than {-cfg.btcFloor}% · spread ≤ {cfg.maxSpread}%. Winners only.
          Dimmed coins show which rule they miss. A filter, <b>not a guarantee</b>: always use a stop-loss.
          <div className="sub" style={{ marginTop: 4 }}>
            Live data: BTC {market.btc == null ? '✗ warming up' : '✓'} · relative volume {market.relVolKnown ? `✓ ${market.relVolKnown} coins` : '✗ (rule skipped)'} · spread {market.spreadKnown ? `✓ ${market.spreadKnown} coins` : '✗ (rule skipped)'}
          </div>
        </div>
        {cfg.learn?.enabled && (
          <div className="rule">
            <b>Auto-learning:</b> {cfg.learn.running ? 'training now…' : `last trained ${ago(cfg.learn.lastRun)}`}
            {cfg.learn.lastVerdict && ` · ${cfg.learn.lastVerdict}`}
            {cfg.learn.lastError && ` · last run failed (${cfg.learn.lastError})`} · retrains every few hours on fresh Binance data.
          </div>
        )}
        {cfg.model?.enabled && (
          <div className="rule">
            <b>Self-learned model active:</b> trained {new Date(cfg.model.trainedAt).toLocaleDateString()} on {cfg.model.samples} past signals. On data it never saw, picks with
            p ≥ {Math.round(cfg.model.threshold * 100)}% hit their target {Math.round(cfg.model.test.win * 100)}% of the time (plain rule: {Math.round(cfg.model.test.ruleWin * 100)}%).
            Past results, not a promise.
          </div>
        )}
      </details>

      {snap.warm < 0.97 && (
        <div className="card empty">Collecting history… {Math.round(snap.warm * 100)}% of the {cfg.windowMin}m window.</div>
      )}
      {paused && <div className="warn"><b>Market falling:</b> BTC is down {pct(market.btc)} over {cfg.windowMin}m, so new signals are paused.</div>}

      {board.length > 0 && (
        <div className="grid">
          <div className="card tile o1">
            <h2>Signals now</h2>
            <div className="stat" style={{ color: market.qualified ? 'var(--accent)' : undefined }}>{market.qualified}</div>
            <div className="keep sub">{market.qualified ? 'pass all rules' : 'none yet'}</div>
            <div className="sub">{market.qualified ? '' : 'showing the strongest winners as Watch · '}{market.count} pairs scanned</div>
          </div>
          <div className="card tile o1">
            <h2>Best pick</h2>
            <div className="stat">{name(top[0].symbol)}</div>
            <div className={`keep ${cls(top[0].change)}`}>{pct(top[0].change)}</div>
            <div className="sub">${price(top[0].price)} · {strength(top[0])} · quality {Math.round(top[0].quality.score)}</div>
          </div>
          <div className="card tile o1">
            <h2>BTC {cfg.windowMin}m</h2>
            <div className={`stat ${cls(market.btc)}`}>{pct(market.btc)}</div>
            <div className="keep sub">{market.up}/{market.count} coins up</div>
            <div className="sub">all coins avg {pct(market.avg)}</div>
          </div>

          <div className="card s8 o5">
            <h2>Top 5 picks · price path over {cfg.windowMin}m (% from start)</h2>
            <ResponsiveContainer width="100%" height={chartH}>
              <LineChart data={lineData}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" tick={AXIS} interval={phone ? 13 : 7} stroke={GRID} />
                <YAxis tick={AXIS} unit="%" stroke={GRID} width={phone ? 42 : 50} />
                <Tooltip content={<Tip />} />
                <Legend formatter={(v) => name(v)} />
                {syms.map((s, k) => (
                  <Line key={s} dataKey={s} name={s} stroke={LINES[k]} strokeWidth={2.5} dot={false} isAnimationActive={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="card s4 o6">
            <h2>Top 5 · {cfg.windowMin}m vs {cfg.trendMin}m change</h2>
            <ResponsiveContainer width="100%" height={chartH}>
              <BarChart data={top.map((r) => ({ ...r, label: name(r.symbol) }))} margin={{ left: -10 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" tick={AXIS} stroke={GRID} />
                <YAxis tick={AXIS} unit="%" stroke={GRID} />
                <Tooltip content={<Tip />} cursor={{ fill: 'var(--accent-bg)' }} />
                <Legend />
                <Bar dataKey="change" name={`${cfg.windowMin}m`} fill="var(--accent)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey={`c${cfg.trendMin}`} name={`${cfg.trendMin}m`} fill="#4e9bff" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="card s8 o2">
            <h2 style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>Signals · winners only {phone ? '(tap a coin)' : '(click a coin)'}</span>
              <span className="sortbtn">
                Sort:
                <button className={sortBy === 'signal' ? 'on' : ''} onClick={() => setSortBy('signal')}>Signal</button>
                <button className={sortBy === 'quality' ? 'on' : ''} onClick={() => setSortBy('quality')}>Quality</button>
              </span>
            </h2>
            {phone ? (
              <div className="coins">
                {list.map((r) => (
                  <CoinCard key={r.symbol} r={r} sel={r.symbol === sel.symbol} onSelect={() => pick(r.symbol)} columns={columns} maxScore={maxScore} stats={[`${cfg.trendMin}m`, `${cfg.confirmMin}m`, 'RSI', 'Rel vol', 'Spread', '24h']} />
                ))}
              </div>
            ) : (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Coin</th>
                      <th>Signal</th>
                      {columns.map(([h]) => <th key={h}>{h}</th>)}
                      <th>Chart</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => (
                      <tr key={r.symbol} className={`${r.qualified ? '' : 'dim'} ${r.symbol === sel.symbol ? 'sel' : ''}`} onClick={() => pick(r.symbol)}>
                        <td title={r.why?.join(' · ')}>{name(r.symbol)}{!r.qualified && r.why?.[0] && <div className="why">{r.why[0]}</div>}</td>
                        <td><span className={`tag ${strength(r)}`}>{strength(r)}</span></td>
                        {columns.map(([h, f]) => <td key={h}>{f(r, maxScore)}</td>)}
                        <td><Spark data={r.spark} up={r.change >= 0} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="sub" style={{ marginTop: 10 }}>
              <b>Quality</b> (0–100) = {parts(cfg).map(([, n, w]) => `${n} ${w}`).join(' · ')}.{' '}
              {cfg.qStrong}+ Strong candidate · {cfg.qWatch}–{cfg.qStrong - 1} Watch · below {cfg.qWatch} Ignore. Initial weights to test, not validated probabilities.
              <b> Ext</b> warns when a coin already ran far in {cfg.windowMin}m ({ext(cfg.scale, 3)}–{ext(cfg.scale, 5)}% investigate · {ext(cfg.scale, 5)}–{ext(cfg.scale, 10)}% confirm · {ext(cfg.scale, 10)}–{ext(cfg.scale, 20)}% chasing · {ext(cfg.scale, 20)}%+ extended): a warning, not a rule.
            </div>
          </div>

          <div className="col">
            <div className="o3" id="picked"><Quality r={sel} cfg={cfg} /></div>
            <div className="o4"><Plan key={snap.mode} r={sel} trade={cfg.trade} /></div>
            <div className="o7"><Scorecard sc={snap.scorecard} cfg={cfg} /></div>
            <div className="o8"><Detail r={sel} cfg={cfg} /></div>
            <div className="o9 card">
              <h2>Alerts (≥ {cfg.alertPct}%)</h2>
              <div className="alerts">
                {alerts.length === 0 && <div className="empty">No alert yet</div>}
                {alerts.map((a) => (
                  <div className="alert" key={a.id}>
                    <span>{name(a.symbol)} <span className="sub">${price(a.price)} · {new Date(a.t).toLocaleTimeString()}</span></span>
                    <span className={cls(a.change)}>{pct(a.change)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      {board.length === 0 && snap.warm >= 0.97 && <div className="card empty">No coin is up right now.</div>}
    </div>
  );
}