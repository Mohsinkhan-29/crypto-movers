import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { profiles, shared } from './config.js';
import { startLearner } from './learner.js';
import { createMarket } from './market.js';
import { startMock } from './mock.js';

// 1h and 15m views are separate markets (own rules, alerts, scorecard) reading ONE shared price history.
const markets = {};
for (const p of Object.values(profiles)) markets[p.name] = createMarket(p, markets.spot?.books);
const all = Object.values(markets);
// What the Binance connection talks to: every market gets every tick; only the first one backfills history.
const feed = { ...markets.spot, onTicks: (a) => all.forEach((m) => m.onTicks(a)), setConnected: (v) => all.forEach((m) => m.setConnected(v)) };

function connectBinance(m) {
  const ws = new WebSocket(m.p.ws);
  ws.on('open', () => (m.setConnected(true), console.log(m.p.name, 'binance connected')));
  ws.on('message', (d) => m.onTicks(JSON.parse(d)));
  ws.on('error', (e) => console.error(m.p.name, 'binance error:', e.message));
  ws.on('close', () => {
    m.setConnected(false);
    setTimeout(() => connectBinance(m), 3000);
  });
}

for (const m of all) await m.restore();
if (shared.mock) startMock(feed);
else (connectBinance(feed), markets.spot.seed().then(() => markets.spot.startRefreshers()));

startLearner();

// Render free web services sleep after 15 min without inbound traffic; pinging our own public URL keeps us awake.
if (process.env.RENDER_EXTERNAL_URL) setInterval(() => fetch(process.env.RENDER_EXTERNAL_URL).catch(() => {}), 10 * 60_000);

const latest = {};
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify({ ok: true, markets: Object.fromEntries(Object.entries(markets).map(([k, m]) => [k, m.snapshot().market.count])) }));
});

// Client picks its view with ?mode=spot (next hour) | spot15 (next 15 minutes)
const wss = new WebSocketServer({ server });
wss.on('connection', (c, req) => {
  const mode = new URL(req.url, 'http://x').searchParams.get('mode');
  c.mode = markets[mode] ? mode : 'spot';
  if (latest[c.mode]) c.send(latest[c.mode]);
});

setInterval(() => {
  for (const [mode, m] of Object.entries(markets)) latest[mode] = JSON.stringify(m.snapshot());
  for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(latest[c.mode]);
}, 1000);

server.listen(shared.port, () => console.log(`listening on ${shared.port}${shared.mock ? ' (mock)' : ''}`));