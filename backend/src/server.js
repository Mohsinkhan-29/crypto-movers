JavaScript
Server
import { profiles, shared } from './config.js';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { profiles, shared } from './config.js';
import { startLearner } from './learner.js';
import { createMarket } from './market.js';
import { startMock } from './mock.js';
 
const markets = Object.fromEntries(Object.values(profiles).map((p) => [p.name, createMarket(p)]));
 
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
 
for (const m of Object.values(markets)) {
  if (shared.mock) startMock(m);
  else (connectBinance(m), m.seed().then(() => m.startRefreshers()));
}
 
startLearner();
 
// Render free web services sleep after 15 min without inbound traffic; pinging our own public URL keeps us awake.
if (process.env.RENDER_EXTERNAL_URL) setInterval(() => fetch(process.env.RENDER_EXTERNAL_URL).catch(() => {}), 10 * 60_000);
 
const latest = {};
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify({ ok: true, markets: Object.fromEntries(Object.entries(markets).map(([k, m]) => [k, m.snapshot().market.count])) }));
});
 
// Client picks its feed with ?mode=spot|futures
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
 