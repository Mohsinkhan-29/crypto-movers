# Crypto Signals (Binance Spot)

Spot-only dashboard: coins with a clean, still-rising 1-hour trend, with a trade plan (entry, target, stop, profit/loss after fees).
`backend/` (Node + ws) → `frontend/` (React + Vite + Recharts).

**Signal rules** (`backend/src/metrics.js` → `strategies.spot`): up ≥ 1.5% in 1h, 15m and 5m not negative, ≥ 55% of steps up, pullback from high ≤ half the gain. Winners only. Strong / Good / Watch = how clean the trend is. It is a momentum filter, not a guarantee.

## Run locally
    cd backend && npm i && npm run dev      # MOCK=1 fake data; `npm start` = real Binance
    cd frontend && npm i && npm run dev     # http://localhost:5173

## Test the rules on real history BEFORE trading
    cd backend
    npm run backtest -- --days 60 --top 60 --horizon 1 --target 1.5 --stop 1 --topn 3 --cost 0.3
Buys the top picks, exits at +target / -stop / horizon, prints net return after costs, win rate, worst loss, how often
target/stop/timeout were hit, per half of the period, next to "buy every coin". `--synthetic` = random data sanity check.
Break-even win rate for +1.5% / -1% with 0.2% fees is about 48%: the rule must beat that on real data, in both halves.

## Self-learning
The server retrains itself every 6h (`LEARN_HOURS`) in a child process and hot-reloads `model.json`; turn off with `LEARN=0`. Manual run:
    cd backend && npm run train -- --days 90 --top 60 --horizon 1 --target 1.5 --stop 1
Builds thousands of past signals from real 5m candles, fits a win-probability model (logistic regression on change, 5m/15m
momentum, trend consistency, pullback, 24h change, volume) and judges it on the **last 20% of time, which it never trained on**.
It writes `src/model.json` and turns the model ON only if rule + model has a positive net return, beats the plain rule, and has
at least 30 test trades. Otherwise it stays OFF and the app keeps the plain rule. When ON, the dashboard shows a `Win prob` column
and ranks by it. Commit `src/model.json` and redeploy to ship a new model. Re-run every week or two; markets change and old models decay.
`--synthetic` (no edge) and `--synthetic --edge` prove the learner refuses to find patterns that aren't there and can find ones that are.

## Deploy (see DEPLOY.md for the click-by-click version)
1. Push this folder to GitHub.
2. **Render** → New → Blueprint (reads `render.yaml`, Frankfurt). Binance blocks US IPs (HTTP 451), keep Frankfurt/Singapore.
   If still blocked: `SPOT_WS=wss://data-stream.binance.vision/ws/!miniTicker@arr`, `SPOT_REST=https://data-api.binance.vision/api/v3`.
3. **Vercel** → Import repo, Root Directory `frontend`, env `VITE_WS_URL=wss://<your-service>.onrender.com`.

## Tuning
`backend/src/config.js` or env: `SPOT_MIN_CHANGE`, `SPOT_WINDOW_MIN`, `SPOT_MIN_CONSISTENCY`, `SPOT_ALERT_PCT`, `SPOT_MIN_VOLUME`.
Your own metrics: add to `customMetrics` in `metrics.js` (new table column). Optional Telegram alerts: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.
