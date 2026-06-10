"""Self-contained pipeline timing test.

Starts backend in-process, sends a WebSocket message, captures all timing logs.
No external dependencies needed beyond the backend's own env.

Usage:
    cd backend && uv run python ../tests/test_pipeline_timing.py
"""

import asyncio
import io
import json
import logging
import sys
import time
import threading

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


async def run_test():
    # ── Capture all backend logs into a buffer ──
    log_buffer = io.StringIO()
    handler = logging.StreamHandler(log_buffer)
    handler.setFormatter(logging.Formatter(
        "%(asctime)s | %(levelname)-7s | %(name)-30s | %(message)s",
        datefmt="%H:%M:%S",
    ))

    # Capture ALL loggers (including 'timing')
    root_logger = logging.getLogger()
    root_logger.setLevel(logging.INFO)
    root_logger.addHandler(handler)

    # Also ensure timing logger is at INFO
    timing_logger = logging.getLogger("timing")
    timing_logger.setLevel(logging.INFO)

    # ── Start the FastAPI app in-process ──
    from dotenv import load_dotenv
    load_dotenv()

    from app.main import app
    from httpx import AsyncClient, ASGITransport

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        # Use the ASGI app directly via websockets
        from starlette.testclient import TestClient

        # TestClient supports websocket
        with TestClient(app) as tc:
            with tc.websocket_connect("/ws") as ws:
                # Get characters
                ws.send_json({"type": "get_characters"})
                r = ws.receive_json()

                # Send chat message
                t0 = time.perf_counter()
                ws.send_json({"type": "text", "text": "Hello! How are you today?"})

                audio_count = 0
                sentence_count = 0
                events = []

                while True:
                    msg = ws.receive_json(mode="text")
                    t = time.perf_counter()
                    elapsed = (t - t0) * 1000

                    if msg["type"] == "sentence":
                        sentence_count += 1
                        events.append({
                            "time_ms": round(elapsed),
                            "type": "sentence",
                            "emotion": msg.get("emotion"),
                            "text": msg.get("japanese", "")[:40],
                        })
                        print(f"  [{elapsed:.0f}ms] SENTENCE #{sentence_count}: "
                              f"{msg.get('emotion','?')} | {msg.get('japanese','')[:40]}")
                    elif msg["type"] == "audio":
                        audio_count += 1
                        events.append({
                            "time_ms": round(elapsed),
                            "type": "audio",
                            "size_bytes": len(msg.get("data", "")) // 4,
                        })
                        print(f"  [{elapsed:.0f}ms] AUDIO #{audio_count}: "
                              f"{len(msg.get('data',''))//4} bytes")
                    elif msg["type"] == "emotion":
                        events.append({
                            "time_ms": round(elapsed),
                            "type": "emotion",
                            "emotion": msg.get("emotion"),
                        })
                        print(f"  [{elapsed:.0f}ms] EMOTION: {msg.get('emotion')}")
                    elif msg["type"] == "done":
                        events.append({"time_ms": round(elapsed), "type": "done"})
                        print(f"  [{elapsed:.0f}ms] DONE "
                              f"(sentences={sentence_count}, audio={audio_count})")
                        break
                    elif msg["type"] == "error":
                        events.append({"time_ms": round(elapsed), "type": "error",
                                       "message": msg.get("message")})
                        print(f"  [{elapsed:.0f}ms] ERROR: {msg.get('message')}")
                        break

    # ── Output backend timing logs ──
    print("\n" + "=" * 80)
    print("BACKEND TIMING LOGS")
    print("=" * 80)
    logs = log_buffer.getvalue()
    for line in logs.splitlines():
        if "timing" in line.lower() or "⏱" in line:
            print(line)

    # ── Save full results ──
    output_path = "pipeline_timing_results.json"
    result = {
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "message": "Hello! How are you today?",
        "events": events,
        "backend_logs": [l for l in logs.splitlines()
                         if "timing" in l.lower() or "⏱" in l],
    }
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2, ensure_ascii=False)
    print(f"\nFull results saved to: {output_path}")


if __name__ == "__main__":
    asyncio.run(run_test())
