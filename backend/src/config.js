// All tunables in one place. Override with env vars on Render.
const num = (k, d) => (process.env[k] ? Number(process.env[k]) : d);
const min = (m) => m * 60_000;

export const shared = {
  port: num('PORT', 8080),
  mock: process.env.MOCK === '1',
  telegramToken: process.env.TELEGRAM_BOT_TOKEN, // optional
  telegramChat: process.env.TELEGRAM_CHAT_ID, // optional
  maxAlerts: 50,
  // Self-learning: the server re-runs backtest/train.js by itself. LEARN=0 turns it off.
  learn: process.env.LEARN ? process.env.LEARN !== '0' : !process.env.MOCK,
  learnEveryMs: min(num('LEARN_HOURS', 6) * 60),
  learnDelayMs: num('LEARN_DELAY_SEC', 90) * 1000, // first run after startup (lets the REST backfill finish)
  learnDays: num('LEARN_DAYS', 45),
  learnTop: num('LEARN_TOP', 50),
  learnArgs: process.env.LEARN_ARGS || '', // extra args for train.js (testing: "--synthetic --edge")
};

// If Binance returns 451/blocked from your Render region, for spot use:
//   SPOT_WS=wss://data-stream.binance.vision/ws/!miniTicker@arr
//   SPOT_REST=https://data-api.binance.vision/api/v3
export const profiles = {
  // SPOT: steady 1-hour winners that are still climbing.
  spot: {
    name: 'spot',
    label: 'Spot',
    ws: process.env.SPOT_WS || 'wss://stream.binance.com:9443/ws/!miniTicker@arr',
    rest: process.env.SPOT_REST || 'https://api.binance.com/api/v3',
    windowMs: min(num('SPOT_WINDOW_MIN', 60)),
    historyMs: min(num('SPOT_WINDOW_MIN', 60) + 5),
    sampleMs: 5000, // one stored price point per 5s per coin
    steps: 12, // trend consistency measured over 12 buckets
    minVolume: num('SPOT_MIN_VOLUME', 2_000_000), // 24h USDT volume floor
    minChange: num('SPOT_MIN_CHANGE', 1.5), // % gain over the window
    minConsistency: num('SPOT_MIN_CONSISTENCY', 0.55), // share of up-steps
    alertPct: num('SPOT_ALERT_PCT', 3),
    // extra filters (set a value that never blocks to switch one off: RSI 101, rel. volume 0, BTC -100, spread 100)
    maxRsi: num('SPOT_MAX_RSI', 90), // skip coins already overextended
    minRelVol: num('SPOT_MIN_REL_VOL', 1.2), // last-hour volume vs the usual hour (24h average)
    btcFloor: num('SPOT_BTC_FLOOR', -0.5), // skip signals while BTC is down more than this % over the window
    maxSpread: num('SPOT_MAX_SPREAD', 0.1), // % bid/ask spread (live only: Binance has no spread history)
    // the trade being scored/learned: buy, sell at +target% or -stop%, or after horizon; cost = fees+slippage round trip
    target: num('TRADE_TARGET', 1.5),
    stop: num('TRADE_STOP', 1),
    cost: num('TRADE_COST', 0.3),
    horizonMs: min(60),
    qStrong: num('Q_STRONG', 80), // Momentum Quality Score labels: >= qStrong 'Strong candidate', >= qWatch 'Watch', else 'Ignore'
    qWatch: num('Q_WATCH', 65),
    trackMax: num('TRACK_MAX', 5), // how many new signals the live scorecard tracks at once
    minTrades: 50, // completed trades before the scorecard may be trusted
    cooldownMs: min(60),
  },
};