"""Pipeline timing instrumentation for latency profiling.

Emits structured ⏱ logs that can be parsed for analysis:
    ⏱ [request_id] STAGE_NAME → NNN.Nms

Usage:
    from app.timing import Timer
    t = Timer("req123")
    t.mark("start")
    ... do work ...
    t.mark("llm_first_token")
    t.report()  # logs all measured intervals
"""

from __future__ import annotations

import logging
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass, field

logger = logging.getLogger("timing")


@dataclass
class Timer:
    """Accumulates timing marks and logs intervals between consecutive marks."""

    request_id: str
    _marks: list[tuple[str, float]] = field(default_factory=list)

    def mark(self, name: str) -> float:
        """Record a timing mark. Returns seconds since epoch (perf_counter)."""
        now = time.perf_counter()
        self._marks.append((name, now))
        return now

    @property
    def start_time(self) -> float | None:
        """Time of the first mark, or None."""
        return self._marks[0][1] if self._marks else None

    def elapsed_ms(self, from_mark: str = "", to_mark: str = "") -> float | None:
        """Elapsed ms between two marks. Empty string means first/last."""
        from_idx = 0 if not from_mark else self._idx(from_mark)
        to_idx = -1 if not to_mark else self._idx(to_mark)
        if from_idx is None or to_idx is None:
            return None
        return (self._marks[to_idx][1] - self._marks[from_idx][1]) * 1000

    def _idx(self, name: str) -> int | None:
        for i, (n, _) in enumerate(self._marks):
            if n == name:
                return i
        return None

    def report(self) -> None:
        """Log all measured intervals as structured timing lines."""
        if len(self._marks) < 2:
            return

        total = (self._marks[-1][1] - self._marks[0][1]) * 1000
        logger.info("⏱ [%s] TOTAL → %.1fms", self.request_id, total)

        for i in range(1, len(self._marks)):
            prev_name, prev_t = self._marks[i - 1]
            cur_name, cur_t = self._marks[i]
            delta_ms = (cur_t - prev_t) * 1000
            logger.info(
                "⏱ [%s] %s → %s → %.1fms",
                self.request_id, prev_name, cur_name, delta_ms,
            )


@asynccontextmanager
async def measure(name: str, request_id: str = ""):
    """Context manager to measure an async block."""
    t0 = time.perf_counter()
    yield
    dt = (time.perf_counter() - t0) * 1000
    logger.info("⏱ [%s] %s → %.1fms", request_id, name, dt)
