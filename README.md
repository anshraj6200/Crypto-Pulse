
# Crypto Pulse: Automated Crypto API Pipeline + Live Dashboard

This project started as a Jupyter notebook that pulled CoinMarketCap data in a loop, appended it with pandas and plotted it with seaborn. It is now a full-stack app:

- A **Python pipeline** runs in the background. It extracts market data from an API, transforms it into one clean schema and loads every snapshot into **SQLite**.
- A **Flask REST API** and a **live event stream** (Server-Sent Events) serve that data.
- An **interactive dashboard** updates by itself every time the pipeline runs.

```
 ┌──────────────┐   ┌──────────────┐   ┌──────────────┐   ┌─────────────────────┐
 │   EXTRACT    │──▶│  TRANSFORM   │──▶│     LOAD     │──▶│      VISUALISE      │
 │ CoinMarketCap│   │ normalise to │   │ append to    │   │ Flask API + SSE push│
 │ / CoinGecko  │   │ one schema,  │   │ SQLite       │   │ → live dashboard    │
 │ / demo feed  │   │ drop bad rows│   │ (history)    │   │                     │
 └──────────────┘   └──────────────┘   └──────────────┘   └─────────────────────┘
        ▲  runs every FETCH_INTERVAL seconds in a background thread, or on demand
```

## Dashboard features

| Feature | What it shows |
|---|---|
| **Live ticker tape** | Scrolling prices and 24h change for the top 25 coins |
| **KPI tiles** | Tracked market cap, 24h volume, BTC dominance, market breadth, pipeline row count |
| **Price history chart** | Any coin, from the history the pipeline collected (1H / 6H / 24H / All), with crosshair tooltip |
| **Top movers** | 24h gainers and losers |
| **Market-cap share** | Dominance bar for the top 5 coins plus "Other" |
| **Converter** | Coin ↔ USD at the live price |
| **Market heatmap** | Squarified treemap: tile size is market cap, colour is % change (1h/24h/7d/30d) |
| **Performance across horizons** | The notebook's `groupby().mean()` + seaborn catplot, now interactive. Pick up to 6 coins, with a chart or table view |
| **Markets table** | Search, sort, filters (watchlist, gainers, losers), 7-day sparklines, and green/red price flashes on update |
| **Coin drawer** | Click any coin for its full history chart, stats, change-by-horizon bars and supply progress |
| **Pipeline panel** | Animated Extract → Transform → Load → Visualise stages and a log of recent runs |
| **Controls** | Fetch now, pause/resume the schedule, countdown ring to the next run, CSV export, light/dark theme |
| **Shortcuts** | `R` fetches now, `/` jumps to search, `Esc` closes panels |

## Quick start

```bash
pip install -r requirements.txt
python run.py
```

Then open **http://127.0.0.1:5000**.

The app works with no configuration. It uses the free **CoinGecko** API, which needs no key. To configure it, copy `.env.example` to `.env`:

| Setting | Meaning |
|---|---|
| `PROVIDER` | `auto` (default), `coinmarketcap`, `coingecko` or `demo` |
| `CMC_API_KEY` | Your CoinMarketCap key. With `auto`, setting it switches the source to CoinMarketCap |
| `FETCH_INTERVAL` | Seconds between runs (the notebook used 60) |
| `COIN_LIMIT` | Number of coins to track |
| `KEEP_DAYS` | How many days of history to keep |

**Presenting offline?** Set `PROVIDER=demo`. It simulates a market and backfills a few hours of history, so every chart is full right away with no internet needed.

## API

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/latest` | Latest snapshot of every coin, plus market summary |
| GET | `/api/history/<coin_id>?hours=24` | Price history collected for one coin |
| GET | `/api/changes?ids=a,b` | Average % change per horizon (the notebook's groupby) |
| GET | `/api/status` | Pipeline status, stats and recent runs |
| GET | `/api/stream` | Server-Sent Events: `run_started` / `run_finished` |
| POST | `/api/fetch` | Run the pipeline now |
| POST | `/api/pause` | `{"paused": true/false}` |
| GET | `/api/export.csv` | Every collected snapshot as CSV |

## Project layout

```
crypto_pulse/
  providers.py   # Extract + Transform: CoinMarketCap, CoinGecko, Demo → one schema
  storage.py     # Load: SQLite schema, queries, CSV export
  collector.py   # background scheduler + event bus
  app.py         # Flask REST API + SSE + static frontend
static/
  index.html, css/style.css, js/app.js   # dashboard (vanilla JS + Chart.js)
run.py           # entry point
Automate API Extraction ... .ipynb       # the original notebook analysis
```

## Tech stack

Python, Flask, SQLite, Requests, vanilla JavaScript, Chart.js, CSS (with no build step).

