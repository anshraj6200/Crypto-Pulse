"""Flask app: REST API + live event stream + the dashboard frontend."""
from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, Response, abort, jsonify, request, send_from_directory

from .collector import Collector
from .providers import make_provider
from .storage import PCT_COLS, Storage

ROOT = Path(__file__).resolve().parent.parent
STATIC = ROOT / "static"


def create_app() -> Flask:
    load_dotenv(ROOT / ".env")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    api_key = os.getenv("CMC_API_KEY") or None
    limit = int(os.getenv("COIN_LIMIT", "50"))
    interval = int(os.getenv("FETCH_INTERVAL", "60"))
    provider = make_provider(os.getenv("PROVIDER", "auto"), api_key, limit)

    db_path = os.getenv("DB_PATH") or str(ROOT / "data" / f"crypto_{provider.name}.db")
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    storage = Storage(db_path)
    collector = Collector(provider, storage, interval, int(os.getenv("KEEP_DAYS", "7")))

    app = Flask(__name__, static_folder=None)
    app.config["collector"] = collector

    # ------------------------------------------------------------- frontend
    @app.get("/")
    def index():
        return send_from_directory(STATIC, "index.html")

    @app.get("/static/<path:path>")
    def static_files(path):
        return send_from_directory(STATIC, path)

    # ------------------------------------------------------------------ API
    @app.get("/api/status")
    def status():
        last = storage.last_ok_run()
        return jsonify(
            provider=provider.name,
            provider_label=provider.label,
            interval=collector.interval,
            running=collector.running,
            paused=collector.paused,
            next_run_in=max(0, round(collector.next_run_at - time.time(), 1)),
            last_run=last,
            stats=storage.stats(),
            runs=storage.recent_runs(20),
            server_time=time.time(),
        )

    @app.get("/api/latest")
    def latest():
        run, coins = storage.latest()
        if not run:
            return jsonify(run=None, coins=[], market=None)
        return jsonify(run=run, coins=coins, market=_market_summary(coins))

    @app.get("/api/history/<coin_id>")
    def history(coin_id):
        hours = float(request.args.get("hours", 24))
        since = time.time() - hours * 3600 if hours > 0 else 0
        return jsonify(coin_id=coin_id, points=storage.history(coin_id, since))

    @app.get("/api/changes")
    def changes():
        ids = [i for i in request.args.get("ids", "").split(",") if i][:12]
        return jsonify(horizons=[c.replace("pct_", "") for c in PCT_COLS],
                       coins=storage.avg_changes(ids))

    @app.post("/api/fetch")
    def fetch_now():
        collector.trigger_now()
        return jsonify(ok=True)

    @app.post("/api/pause")
    def pause():
        collector.set_paused(bool((request.get_json(silent=True) or {}).get("paused", True)))
        return jsonify(ok=True, paused=collector.paused)

    @app.get("/api/export.csv")
    def export_csv():
        return Response(
            storage.export_csv(),
            mimetype="text/csv",
            headers={"Content-Disposition": f"attachment; filename=crypto_snapshots_{int(time.time())}.csv"},
        )

    @app.get("/api/stream")
    def stream():
        def gen():
            version = collector.version
            yield "retry: 3000\n\n"
            while True:
                version, event = collector.wait_event(version, timeout=15)
                if event is None:
                    yield ": keep-alive\n\n"
                else:
                    yield f"data: {json.dumps(event)}\n\n"

        return Response(gen(), mimetype="text/event-stream",
                        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    @app.errorhandler(404)
    def not_found(_):
        if request.path.startswith("/api/"):
            return jsonify(error="not found"), 404
        return send_from_directory(STATIC, "index.html")

    collector.start()
    return app


def _market_summary(coins):
    total_mcap = sum(c["market_cap"] or 0 for c in coins)
    total_vol = sum(c["volume_24h"] or 0 for c in coins)
    with_24h = [c for c in coins if c["pct_24h"] is not None]
    up = sum(1 for c in with_24h if c["pct_24h"] > 0)
    # cap-weighted 24h change of the tracked market
    weighted = (
        sum((c["market_cap"] or 0) * c["pct_24h"] for c in with_24h) / total_mcap
        if total_mcap else 0
    )
    ranked = sorted(with_24h, key=lambda c: c["pct_24h"])
    pick = lambda c: {"id": c["id"], "name": c["name"], "symbol": c["symbol"], "pct_24h": c["pct_24h"]}
    dominance = [
        {"id": c["id"], "symbol": c["symbol"], "name": c["name"],
         "share": (c["market_cap"] or 0) / total_mcap * 100 if total_mcap else 0}
        for c in coins[:5]
    ]
    return {
        "total_market_cap": total_mcap,
        "total_volume_24h": total_vol,
        "weighted_change_24h": weighted,
        "breadth_up": up,
        "breadth_total": len(with_24h),
        "top_gainers": [pick(c) for c in reversed(ranked[-3:])],
        "top_losers": [pick(c) for c in ranked[:3]],
        "dominance": dominance,
    }


def main():
    app = create_app()
    port = int(os.getenv("PORT", "5000"))
    print(f"\n  Crypto Pulse running ->  http://127.0.0.1:{port}\n")
    app.run(host=os.getenv("HOST", "127.0.0.1"), port=port, threaded=True, use_reloader=False)
