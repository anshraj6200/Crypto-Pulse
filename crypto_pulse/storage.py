"""SQLite storage: every pipeline run appends one snapshot per coin.

This replaces the notebook's in-memory `pd.concat` with a durable table, so the
history survives restarts and can be queried by the API.
"""
from __future__ import annotations

import csv
import io
import json
import sqlite3
import threading

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ts          REAL NOT NULL,
    provider    TEXT NOT NULL,
    status      TEXT NOT NULL,          -- ok | error
    coins       INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    trigger     TEXT NOT NULL DEFAULT 'schedule',
    error       TEXT
);
CREATE TABLE IF NOT EXISTS snapshots (
    run_id             INTEGER NOT NULL REFERENCES runs(id),
    ts                 REAL NOT NULL,
    coin_id            TEXT NOT NULL,
    rank               INTEGER,
    price              REAL,
    market_cap         REAL,
    volume_24h         REAL,
    pct_1h             REAL,
    pct_24h            REAL,
    pct_7d             REAL,
    pct_30d            REAL,
    pct_60d            REAL,
    pct_90d            REAL,
    circulating_supply REAL
);
CREATE INDEX IF NOT EXISTS ix_snap_coin_ts ON snapshots(coin_id, ts);
CREATE INDEX IF NOT EXISTS ix_snap_run ON snapshots(run_id);
CREATE TABLE IF NOT EXISTS coins (
    id         TEXT PRIMARY KEY,
    name       TEXT, symbol TEXT, slug TEXT, logo TEXT,
    max_supply REAL,
    sparkline  TEXT
);
"""

SNAP_COLS = ["rank", "price", "market_cap", "volume_24h", "pct_1h", "pct_24h",
             "pct_7d", "pct_30d", "pct_60d", "pct_90d", "circulating_supply"]
PCT_COLS = ["pct_1h", "pct_24h", "pct_7d", "pct_30d", "pct_60d", "pct_90d"]


class Storage:
    def __init__(self, path: str):
        self.path = path
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(SCHEMA)

    # ------------------------------------------------------------------ writes
    def save_run(self, ts, provider, coins, duration_ms, trigger="schedule"):
        with self.lock, self.db:
            cur = self.db.execute(
                "INSERT INTO runs(ts, provider, status, coins, duration_ms, trigger) "
                "VALUES (?,?,?,?,?,?)",
                (ts, provider, "ok", len(coins), duration_ms, trigger),
            )
            run_id = cur.lastrowid
            self.db.executemany(
                f"INSERT INTO snapshots(run_id, ts, coin_id, {', '.join(SNAP_COLS)}) "
                f"VALUES (?,?,?,{', '.join('?' * len(SNAP_COLS))})",
                [(run_id, ts, c["id"], *[c.get(k) for k in SNAP_COLS]) for c in coins],
            )
            self.db.executemany(
                "INSERT INTO coins(id, name, symbol, slug, logo, max_supply, sparkline) "
                "VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                "name=excluded.name, symbol=excluded.symbol, slug=excluded.slug, "
                "logo=excluded.logo, max_supply=excluded.max_supply, "
                "sparkline=COALESCE(excluded.sparkline, coins.sparkline)",
                [(c["id"], c["name"], c["symbol"], c.get("slug"), c.get("logo"),
                  c.get("max_supply"),
                  json.dumps(c["sparkline"]) if c.get("sparkline") else None)
                 for c in coins],
            )
            return run_id

    def save_error(self, ts, provider, error, duration_ms, trigger="schedule"):
        with self.lock, self.db:
            self.db.execute(
                "INSERT INTO runs(ts, provider, status, duration_ms, trigger, error) "
                "VALUES (?,?,?,?,?,?)",
                (ts, provider, "error", duration_ms, trigger, str(error)[:500]),
            )

    # ------------------------------------------------------------------- reads
    def _q(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.db.execute(sql, args).fetchall()]

    def last_ok_run(self):
        rows = self._q("SELECT * FROM runs WHERE status='ok' ORDER BY id DESC LIMIT 1")
        return rows[0] if rows else None

    def recent_runs(self, limit=25):
        return self._q("SELECT * FROM runs ORDER BY id DESC LIMIT ?", (limit,))

    def stats(self):
        r = self._q(
            "SELECT COUNT(*) AS runs, SUM(status='ok') AS ok, SUM(status='error') AS errors, "
            "MIN(ts) AS first_ts, AVG(CASE WHEN status='ok' THEN duration_ms END) AS avg_ms FROM runs"
        )[0]
        r["rows"] = self._q("SELECT COUNT(*) AS n FROM snapshots")[0]["n"]
        return r

    def latest(self):
        run = self.last_ok_run()
        if not run:
            return None, []
        coins = self._q(
            "SELECT s.*, c.name, c.symbol, c.slug, c.logo, c.max_supply, c.sparkline AS spark_json "
            "FROM snapshots s JOIN coins c ON c.id = s.coin_id "
            "WHERE s.run_id = ? ORDER BY s.rank", (run["id"],),
        )
        prev = {
            r["coin_id"]: r["price"]
            for r in self._q(
                "SELECT coin_id, price FROM snapshots WHERE run_id = "
                "(SELECT MAX(run_id) FROM snapshots WHERE run_id < ?)", (run["id"],))
        }
        for c in coins:
            c["id"] = c.pop("coin_id")
            spark = c.pop("spark_json")
            c["sparkline"] = json.loads(spark) if spark else None
            c["prev_price"] = prev.get(c["id"])
        # Fall back to our own collected history for providers without sparklines
        missing = [c for c in coins if not c["sparkline"]]
        if missing:
            hist = self.price_series([c["id"] for c in missing], points=56)
            for c in missing:
                c["sparkline"] = hist.get(c["id"]) or None
        return run, coins

    def price_series(self, coin_ids, points=56):
        """Last N collected prices per coin (oldest first)."""
        out = {}
        for cid in coin_ids:
            rows = self._q(
                "SELECT price FROM snapshots WHERE coin_id=? ORDER BY ts DESC LIMIT ?",
                (cid, points),
            )
            out[cid] = [r["price"] for r in reversed(rows)]
        return out

    def history(self, coin_id, since_ts=0, max_points=400):
        rows = self._q(
            "SELECT ts, price, market_cap, volume_24h FROM snapshots "
            "WHERE coin_id=? AND ts>=? ORDER BY ts", (coin_id, since_ts),
        )
        if len(rows) > max_points:  # downsample evenly, keep the last point
            step = len(rows) / max_points
            rows = [rows[int(i * step)] for i in range(max_points - 1)] + [rows[-1]]
        return rows

    def avg_changes(self, coin_ids):
        """The notebook's `df.groupby('name')[percent_change_*].mean()`, in SQL."""
        if not coin_ids:
            return []
        marks = ",".join("?" * len(coin_ids))
        avgs = ", ".join(f"AVG(s.{c}) AS {c}" for c in PCT_COLS)
        return self._q(
            f"SELECT s.coin_id AS id, c.name, c.symbol, COUNT(*) AS samples, {avgs} "
            f"FROM snapshots s JOIN coins c ON c.id=s.coin_id "
            f"WHERE s.coin_id IN ({marks}) GROUP BY s.coin_id", tuple(coin_ids),
        )

    def export_csv(self, limit=50000):
        rows = self._q(
            f"SELECT datetime(s.ts,'unixepoch') AS timestamp_utc, c.name, c.symbol, "
            f"{', '.join('s.' + k for k in SNAP_COLS)} "
            "FROM snapshots s JOIN coins c ON c.id=s.coin_id ORDER BY s.ts DESC, s.rank LIMIT ?",
            (limit,),
        )
        buf = io.StringIO()
        if rows:
            w = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
            w.writeheader()
            w.writerows(rows)
        return buf.getvalue()

    def prune(self, keep_days):
        """Keep the database from growing forever."""
        import time
        cutoff = time.time() - keep_days * 86400
        with self.lock, self.db:
            self.db.execute("DELETE FROM snapshots WHERE ts < ?", (cutoff,))
            self.db.execute("DELETE FROM runs WHERE ts < ?", (cutoff,))
