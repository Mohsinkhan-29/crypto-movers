# Deploy in ~10 minutes (everything after this runs and learns by itself)

Render and Vercel deploy from a GitHub repo, so one GitHub step comes first.

## 1. Put the code on GitHub
1. Unzip `crypto-movers.zip`. Open the `crypto-movers` folder.
2. On github.com create a new repository (e.g. `crypto-signals`), then **Add file → Upload files** and drag in the
   *contents* of the folder: `backend/`, `frontend/`, `render.yaml`, `README.md`, `DEPLOY.md`
   (so `render.yaml` sits at the repo root). Commit.

## 2. Backend on Render (live feed + auto-learning)
1. render.com → **New → Blueprint** → pick your repo → **Apply**. (It reads `render.yaml`: free plan, Frankfurt.)
2. Wait for "Live". Copy the service URL, e.g. `https://crypto-movers-api.onrender.com`. Open it: you should see `{"ok":true,...}`.
3. If the URL is NOT exactly `https://crypto-movers-api.onrender.com`, remember it for step 3.
4. If the logs show Binance errors 451/403: Environment → add
   `SPOT_WS=wss://data-stream.binance.vision/ws/!miniTicker@arr` and `SPOT_REST=https://data-api.binance.vision/api/v3`.

## 3. Website on Vercel
1. vercel.com → **Add New → Project** → import the same repo → **Root Directory: `frontend`**.
2. Environment variable `VITE_WS_URL` = your Render URL with `wss://` (e.g. `wss://crypto-movers-api.onrender.com`)
   (not needed if your Render URL is exactly the example above). Deploy.
3. Open the Vercel link. The first load can take ~50 s while the free Render server wakes up.

## What runs by itself
- The server connects to Binance, backfills the last hour, and updates every second.
- ~90 s after start, then every 6 h, it **retrains on fresh Binance candles** and hot-swaps the model only if it beats the
  plain rule on data it never saw. No commands needed. Status shows in the "Auto-learning" banner.
- Every signal is **scored live** (target / stop / timeout) in the Live scorecard.
- It pings its own URL every 10 min to stay awake on Render's free plan. For extra safety add a free uptime monitor
  (e.g. UptimeRobot, HTTP check every 5 min) on the Render URL.

## Limits to know
- Free Render restarts clear the live scorecard and the learned model; it relearns within ~2 minutes of every start.
- Nothing here is a guarantee. Watch the Live scorecard for a few days before risking real money.
