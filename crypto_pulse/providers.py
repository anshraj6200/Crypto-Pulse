"""Data providers.

Every provider returns a list of coins in one common shape, so the rest of the
pipeline never cares where the data came from:

    {id, rank, name, symbol, slug, logo, price, market_cap, volume_24h,
     pct_1h, pct_24h, pct_7d, pct_30d, pct_60d, pct_90d,
     circulating_supply, max_supply, sparkline}

* CoinMarketCap - the original source of this project (needs CMC_API_KEY).
* CoinGecko     - public API, no key needed.
* Demo          - a seeded random walk, so the dashboard works offline.
"""
from __future__ import annotations

import math
import random
import time

import requests

TIMEOUT = 20


class ProviderError(RuntimeError):
    pass


class CoinMarketCapProvider:
    name = "coinmarketcap"
    label = "CoinMarketCap"
    URL = "https://pro-api.coinmarketcap.com/v1/cryptocurrency/listings/latest"

    def __init__(self, api_key: str, limit: int = 50):
        self.limit = limit
        self.session = requests.Session()
        self.session.headers.update(
            {"Accepts": "application/json", "X-CMC_PRO_API_KEY": api_key}
        )

    def fetch(self) -> list[dict]:
        try:
            r = self.session.get(
                self.URL,
                params={"start": "1", "limit": str(self.limit), "convert": "USD"},
                timeout=TIMEOUT,
            )
            r.raise_for_status()
            payload = r.json()
        except (requests.RequestException, ValueError) as e:
            raise ProviderError(f"CoinMarketCap request failed: {e}") from e
        if "data" not in payload:
            raise ProviderError("CoinMarketCap response has no 'data' field")

        coins = []
        for c in payload["data"]:
            q = c.get("quote", {}).get("USD", {})
            coins.append(
                {
                    "id": str(c["id"]),
                    "rank": c.get("cmc_rank"),
                    "name": c["name"],
                    "symbol": c["symbol"],
                    "slug": c.get("slug"),
                    "logo": f"https://s2.coinmarketcap.com/static/img/coins/64x64/{c['id']}.png",
                    "price": q.get("price"),
                    "market_cap": q.get("market_cap"),
                    "volume_24h": q.get("volume_24h"),
                    "pct_1h": q.get("percent_change_1h"),
                    "pct_24h": q.get("percent_change_24h"),
                    "pct_7d": q.get("percent_change_7d"),
                    "pct_30d": q.get("percent_change_30d"),
                    "pct_60d": q.get("percent_change_60d"),
                    "pct_90d": q.get("percent_change_90d"),
                    "circulating_supply": c.get("circulating_supply"),
                    "max_supply": c.get("max_supply"),
                    "sparkline": None,
                }
            )
        return coins


class CoinGeckoProvider:
    name = "coingecko"
    label = "CoinGecko"
    URL = "https://api.coingecko.com/api/v3/coins/markets"

    def __init__(self, limit: int = 50):
        self.limit = limit
        self.session = requests.Session()
        self.session.headers.update({"Accept": "application/json", "User-Agent": "crypto-pulse/1.0"})

    def fetch(self) -> list[dict]:
        try:
            r = self.session.get(
                self.URL,
                params={
                    "vs_currency": "usd",
                    "order": "market_cap_desc",
                    "per_page": str(self.limit),
                    "page": "1",
                    "sparkline": "true",
                    "price_change_percentage": "1h,24h,7d,30d,200d,1y",
                },
                timeout=TIMEOUT,
            )
            r.raise_for_status()
            data = r.json()
        except (requests.RequestException, ValueError) as e:
            raise ProviderError(f"CoinGecko request failed: {e}") from e
        if not isinstance(data, list):
            raise ProviderError(f"Unexpected CoinGecko response: {str(data)[:200]}")

        coins = []
        for c in data:
            spark = (c.get("sparkline_in_7d") or {}).get("price") or None
            if spark and len(spark) > 60:  # thin 168 hourly points to ~56
                step = math.ceil(len(spark) / 56)
                spark = spark[::step]
            coins.append(
                {
                    "id": c["id"],
                    "rank": c.get("market_cap_rank"),
                    "name": c["name"],
                    "symbol": (c.get("symbol") or "").upper(),
                    "slug": c["id"],
                    "logo": c.get("image"),
                    "price": c.get("current_price"),
                    "market_cap": c.get("market_cap"),
                    "volume_24h": c.get("total_volume"),
                    "pct_1h": c.get("price_change_percentage_1h_in_currency"),
                    "pct_24h": c.get("price_change_percentage_24h_in_currency"),
                    "pct_7d": c.get("price_change_percentage_7d_in_currency"),
                    "pct_30d": c.get("price_change_percentage_30d_in_currency"),
                    # CoinGecko has no 60d/90d; nearest horizons it offers
                    "pct_60d": None,
                    "pct_90d": c.get("price_change_percentage_200d_in_currency"),
                    "circulating_supply": c.get("circulating_supply"),
                    "max_supply": c.get("max_supply"),
                    "sparkline": spark,
                }
            )
        return coins


# --------------------------------------------------------------------------- demo
_DEMO_COINS = [
    # name, symbol, start price, circulating supply, max supply, volatility
    ("Bitcoin", "BTC", 97000, 19.8e6, 21e6, 0.0025),
    ("Ethereum", "ETH", 3400, 120.4e6, None, 0.0035),
    ("XRP", "XRP", 2.3, 57.6e9, 100e9, 0.005),
    ("Tether USDt", "USDT", 1.0, 140e9, None, 0.00005),
    ("Solana", "SOL", 210, 480e6, None, 0.005),
    ("BNB", "BNB", 690, 144e6, 200e6, 0.003),
    ("USDC", "USDC", 1.0, 44e9, None, 0.00005),
    ("Dogecoin", "DOGE", 0.38, 147e9, None, 0.006),
    ("Cardano", "ADA", 1.02, 35e9, 45e9, 0.0055),
    ("TRON", "TRX", 0.26, 86e9, None, 0.004),
    ("Chainlink", "LINK", 24.5, 638e6, 1e9, 0.0055),
    ("Avalanche", "AVAX", 45, 410e6, 720e6, 0.006),
    ("Stellar", "XLM", 0.44, 30e9, 50e9, 0.005),
    ("Toncoin", "TON", 6.2, 2.55e9, None, 0.0045),
    ("Shiba Inu", "SHIB", 0.000025, 589e12, None, 0.0065),
    ("Sui", "SUI", 4.3, 2.9e9, 10e9, 0.007),
    ("Polkadot", "DOT", 8.9, 1.53e9, None, 0.0055),
    ("Hedera", "HBAR", 0.29, 38e9, 50e9, 0.006),
    ("Bitcoin Cash", "BCH", 520, 19.8e6, 21e6, 0.0045),
    ("Litecoin", "LTC", 118, 75e6, 84e6, 0.0045),
    ("Uniswap", "UNI", 15.4, 600e6, 1e9, 0.006),
    ("Pepe", "PEPE", 0.000021, 420e12, 420.69e12, 0.008),
    ("NEAR Protocol", "NEAR", 6.8, 1.2e9, None, 0.0065),
    ("Aptos", "APT", 12.1, 560e6, None, 0.0065),
    ("Internet Computer", "ICP", 12.5, 480e6, None, 0.006),
]


class DemoProvider:
    """Deterministic-ish random walk with momentum, so charts look alive."""

    name = "demo"
    label = "Demo (simulated)"

    def __init__(self, limit: int = 50, seed: int = 42):
        self.rng = random.Random(seed)
        self.coins = _DEMO_COINS[:limit]
        self.prices = {s: p for _, s, p, *_ in self.coins}
        self.drift = {s: 0.0 for _, s, *_ in self.coins}
        # Long-horizon changes: fixed per coin, nudged over time
        self.long = {
            s: {k: self.rng.uniform(-1, 1) * m * (0.005 if s in ("USDT", "USDC") else 1) for k, m in
                (("pct_7d", 12), ("pct_30d", 25), ("pct_60d", 40), ("pct_90d", 60))}
            for _, s, *_ in self.coins
        }
        self.history: dict[str, list[float]] = {s: [] for _, s, *_ in self.coins}
        self.turnover = {s: self.rng.uniform(0.02, 0.09) for _, s, *_ in self.coins}

    def step(self):
        market = self.rng.gauss(0, 0.0015)  # common market factor
        for _, sym, _, _, _, vol in self.coins:
            if sym in ("USDT", "USDC"):
                self.prices[sym] = 1 + self.rng.gauss(0, 0.0003)
            else:
                self.drift[sym] = 0.92 * self.drift[sym] + self.rng.gauss(0, vol * 0.04)
                shock = 0.35 * (market * (vol / 0.004) + self.rng.gauss(0, vol)) + self.drift[sym]
                self.prices[sym] *= math.exp(shock)
            h = self.history[sym]
            h.append(self.prices[sym])
            if len(h) > 1500:
                del h[0]

    def _pct(self, sym, back):
        h = self.history[sym]
        if len(h) <= 1:
            return 0.0
        ref = h[max(0, len(h) - 1 - back)]
        return (h[-1] / ref - 1) * 100

    def fetch(self) -> list[dict]:
        self.step()
        out = []
        for i, (name, sym, _, supply, max_supply, _) in enumerate(self.coins):
            price = self.prices[sym]
            long = self.long[sym]
            for k in long:
                long[k] += self.rng.gauss(0, 0.0003 if sym in ("USDT", "USDC") else 0.05)
            out.append(
                {
                    "id": f"demo-{sym.lower()}",
                    "rank": i + 1,
                    "name": name,
                    "symbol": sym,
                    "slug": name.lower().replace(" ", "-"),
                    "logo": None,
                    "price": price,
                    "market_cap": price * supply,
                    "volume_24h": price * supply * self.turnover[sym] * (1 + self.rng.gauss(0, 0.01)),
                    "pct_1h": self._pct(sym, 60),
                    "pct_24h": self._pct(sym, 1440) + long["pct_7d"] * 0.25,
                    **long,
                    "circulating_supply": supply,
                    "max_supply": max_supply,
                    "sparkline": None,
                }
            )
        out.sort(key=lambda c: -c["market_cap"])
        for i, c in enumerate(out):
            c["rank"] = i + 1
        return out


def make_provider(name: str, api_key: str | None, limit: int):
    name = (name or "auto").lower()
    if name == "auto":
        name = "coinmarketcap" if api_key else "coingecko"
    if name == "coinmarketcap":
        if not api_key:
            raise SystemExit("PROVIDER=coinmarketcap needs CMC_API_KEY in your .env")
        return CoinMarketCapProvider(api_key, limit)
    if name == "coingecko":
        return CoinGeckoProvider(limit)
    if name == "demo":
        return DemoProvider(limit)
    raise SystemExit(f"Unknown PROVIDER '{name}' (use auto, coinmarketcap, coingecko or demo)")


def now() -> float:
    return time.time()
