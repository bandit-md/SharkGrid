# SharkGrid

AI-assisted trading research: plain-English strategy generator, charts, signals, backtesting and Pine Script v6 export. Zero npm dependencies; Node 22.13+.

> Research software only. Not financial advice. Backtests are hypothetical.

## Run

```bash
cp .env.example .env
npm start            # http://localhost:3000
npm test
```

Register in the app, then make yourself admin: `npm run admin -- grant you@example.com`.
Password reset (no email service yet): `npm run admin -- reset-password user@example.com`.

## What works without keys

Charts and market data, the rule-based generator, chart read-out, signals, backtests, Monte Carlo, optimiser (paid plans), market scanner, Pine export (paid plans), library, admin.

- `ANTHROPIC_API_KEY` enables AI generation, chat and Pine debugging (costs credits).
- Stripe keys enable payments. Without them nobody can upgrade.

## Stripe setup (use test mode first)

1. Set `STRIPE_SECRET_KEY`, run `npm run stripe:setup`, copy the printed price IDs into `.env`.
2. Add a webhook to `APP_URL/api/stripe/webhook` with the events the script lists; set `STRIPE_WEBHOOK_SECRET`.
3. Enable the Customer Portal and allow switching between the four subscription prices.

Prices, credits and limits live in `server/plans.js`.

## Deploy

```bash
docker build -t sharkgrid .
docker run -p 3000:3000 -v sharkgrid:/data --env-file .env -e APP_URL=https://your.domain sharkgrid
```

Put it behind HTTPS (set `TRUST_PROXY=1` behind a reverse proxy) and back up the `/data` volume.

## Layout

| Path | Contents |
|---|---|
| `shared/` | Indicators, strategy format, backtester, parser, Pine compiler, analysis |
| `server/` | HTTP API, auth, SQLite, market data, AI, Stripe, admin metrics |
| `public/` | Web app |
| `test/` | Tests (use synthetic candles; the app never does) |

## Limits and launch checklist

- [ ] Verify live market data from your host (response formats match real samples; end-to-end fetching from your server is untested).
- [ ] Compile exported Pine in TradingView for each indicator you rely on. The in-app check is static only. TradingView results will differ somewhat (fills, feed, history, stop timing on the entry bar).
- [ ] Run a full Stripe test-mode purchase, upgrade, cancellation and webhook cycle.
- [ ] Make one real AI generation, chat and debug call.
- [ ] Check market data licensing for commercial redistribution (Binance, Coinbase) and TradingView widget terms.
- [ ] Get legal advice on UK financial promotion rules (cryptoasset marketing is FCA-regulated) and whether signals count as regulated advice.
- [ ] Complete the draft Terms and Privacy pages; sort VAT/tax.
- [ ] Not built: email verification and self-service password reset, 2FA, equities/forex data, push alerts.
- Scaling: single process with SQLite and in-memory cache/rate limits. For multiple instances move to Postgres and a shared store.
- The TradingView tab is their hosted widget; it cannot run your custom script.
