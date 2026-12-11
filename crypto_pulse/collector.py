"""Background pipeline: Extract (API) -> Transform (normalise) -> Load (SQLite).

Replaces the notebook's `for i in range(333): api_runner(); sleep(60)` loop with
a daemon thread that runs forever, can be triggered on demand, and notifies
connected browsers (Server-Sent Events) after every run.
"""
from __future__ import annotations

import logging
import threading
import time

from .providers import DemoProvider, ProviderError

log = logging.getLogger("crypto_pulse")


class Collector:
    def __init__(self, provider, storage, interval: int, keep_days: int = 7):
        self.provider = provider
        self.storage = storage
        self.interval = max(10, int(interval))
        self.keep_days = keep_days
        self._wake = threading.Event()
        self._trigger = "schedule"
        self.running = False  # a fetch is in progress
        self.next_run_at = time.time()
        self.paused = False
        # Event bus for SSE subscribers
        self.version = 0
        self.last_event: dict = {}
        self._cond = threading.Condition()

    # ------------------------------------------------------------------ control
    def start(self):
        if isinstance(self.provider, DemoProvider):
            self._backfill_demo()
        threading.Thread(target=self._loop, name="collector", daemon=True).start()

    def trigger_now(self):
        self._trigger = "manual"
        self._wake.set()

    def set_paused(self, paused: bool):
        self.paused = paused
        self._publish({"type": "status", "paused": paused})
        if not paused:
            self._wake.set()

    # --------------------------------------------------------------------- loop
    def _loop(self):
        while True:
            if not self.paused or self._trigger == "manual":
                self.run_once(self._trigger)
            self._trigger = "schedule"
            self.next_run_at = time.time() + self.interval
            self._wake.wait(self.interval)
            self._wake.clear()

    def run_once(self, trigger="schedule"):
        self.running = True
        self._publish({"type": "run_started", "trigger": trigger})
        t0 = time.time()
        try:
            coins = self.provider.fetch()                       # Extract
            coins = [c for c in coins if c.get("price")]         # Transform
            if not coins:
                raise ProviderError("Provider returned no coins")
            ms = int((time.time() - t0) * 1000)
            run_id = self.storage.save_run(t0, self.provider.name, coins, ms, trigger)  # Load
            log.info("run %s ok: %s coins in %sms (%s)", run_id, len(coins), ms, trigger)
            self._publish({"type": "run_finished", "status": "ok", "run_id": run_id,
                           "coins": len(coins), "duration_ms": ms})
            if run_id % 100 == 0:
                self.storage.prune(self.keep_days)
        except Exception as e:  # never let the thread die
            ms = int((time.time() - t0) * 1000)
            self.storage.save_error(t0, self.provider.name, e, ms, trigger)
            log.warning("run failed: %s", e)
            self._publish({"type": "run_finished", "status": "error", "error": str(e)[:300]})
        finally:
            self.running = False

    def _backfill_demo(self, points=360):
        """Give demo mode a few hours of history so charts aren't empty."""
        if self.storage.last_ok_run():
            return
        start = time.time() - points * self.interval
        for i in range(points):
            coins = self.provider.fetch()
            self.storage.save_run(start + i * self.interval, self.provider.name, coins, 0, "backfill")
        log.info("demo: backfilled %s runs", points)

    # ---------------------------------------------------------------- event bus
    def _publish(self, event: dict):
        with self._cond:
            self.version += 1
            event["ts"] = time.time()
            self.last_event = event
            self._cond.notify_all()

    def wait_event(self, last_version: int, timeout: float = 15):
        with self._cond:
            self._cond.wait_for(lambda: self.version != last_version, timeout)
            return self.version, (self.last_event if self.version != last_version else None)
