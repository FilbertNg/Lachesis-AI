"""Lachesis AI — FastAPI application entry point."""

from __future__ import annotations

import logging
import sys
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import TYPE_CHECKING

from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.websocket import SessionState, handle_text_chat
from app.characters import CHARACTERS, create_character, update_character
from app.knowledge import store as knowledge_store
from app.knowledge.pipeline import process_document
from app.memory import (
    init_db, shutdown_db, finalize_session,
    create_conversation, list_conversations, get_conversation,
    get_conversation_messages, delete_conversation, update_conversation_count,
    purge_removed_user_info_fields,
)

if TYPE_CHECKING:
    from app.tts.bert_vits import TTSEngine

load_dotenv()

# ── Logging configuration ─────────────────────────────────────────────────
# Fix Windows console encoding for Unicode chars in timing logs
if sys.stdout and hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)-30s | %(message)s",
    datefmt="%H:%M:%S",
    stream=sys.stdout,
)
for _noisy in ("httpx", "httpcore", "urllib3", "multipart"):
    logging.getLogger(_noisy).setLevel(logging.WARNING)

logger = logging.getLogger(__name__)

# Lazy-loaded engines (loaded once on first use)
_tts_engine: TTSEngine | None = None


def get_tts_engine() -> TTSEngine:
    """Get or lazily initialize the TTS engine."""
    global _tts_engine
    if _tts_engine is None:
        from app.tts.bert_vits import TTSEngine

        logger.info("Initializing TTS engine (Style-Bert-VITS2 client)...")
        _tts_engine = TTSEngine()
        logger.info("TTS engine ready")
    return _tts_engine


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan — startup and shutdown hooks."""
    # Initialize memory database
    init_db()
    purge_removed_user_info_fields()

    # ── Preload TTS engine ────────────────────────────────────────────────────
    # 1) Fetch the style cache (eliminates a ~658ms first-call lookup).
    # 2) Run ONE dummy synthesis. The first /voice call after a TTS container
    #    (re)start is ~12s — Style-Bert-VITS2 lazily loads the model + inits the
    #    CUDA context on first inference. Warming it here moves that off the
    #    first chat message's critical path. The CUDA context is shared across
    #    voice models, so a single synthesis warms all of them.
    tts = get_tts_engine()
    try:
        await tts._fetch_available_styles()
        logger.info("TTS style cache preloaded")
    except Exception as e:
        logger.warning("TTS style preload failed (non-fatal): %s", e)
    try:
        await tts.synthesize("こんにちは", emotion="neutral")
        logger.info("TTS model warmed (dummy synthesis)")
    except Exception as e:
        logger.warning("TTS warmup synthesis failed (non-fatal): %s", e)

    # ── Preload Langfuse tracing handler ──────────────────────────────────────
    # Its cold init is ~4s (langfuse imports + Langfuse() construction +
    # auth_check() network round-trip) and otherwise runs SYNCHRONOUSLY inside
    # the first llm.astream() — freezing the event loop and stalling the filler
    # TTS meant to mask first-token latency. Warming it here moves all of that
    # to startup. No-op if Langfuse isn't configured.
    try:
        from app.observability import get_callbacks
        get_callbacks()
        logger.info("Langfuse handler preloaded")
    except Exception as e:
        logger.warning("Langfuse preload failed (non-fatal): %s", e)

    logger.info(
        "Lachesis AI starting up — %d characters loaded, memory DB initialized, TTS + Langfuse preloaded",
        len(CHARACTERS),
    )
    yield
    # Shutdown
    global _tts_engine
    if _tts_engine is not None:
        await _tts_engine.close()
    _tts_engine = None
    shutdown_db()
    logger.info("Lachesis AI shut down — memory DB closed")


app = FastAPI(title="Lachesis AI", version="0.2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, str]:
    """Health check endpoint."""
    return {"status": "ok"}


@app.get("/characters")
async def list_characters() -> list[dict]:
    """List all available character profiles."""
    return [char.to_api_dict() for char in CHARACTERS.values()]


@app.get("/characters/{character_id}")
async def get_character_full(character_id: str) -> dict:
    """Return the full character data (all fields) for editing."""
    from fastapi.responses import JSONResponse

    if character_id not in CHARACTERS:
        return JSONResponse(status_code=404, content={"detail": f"Unknown character: {character_id}"})
    return CHARACTERS[character_id]._data


@app.put("/characters/{character_id}")
async def api_update_character(character_id: str, body: dict) -> dict:
    """Update an existing character's full data."""
    from fastapi.responses import JSONResponse

    body["id"] = character_id  # Ensure ID matches URL
    try:
        profile = update_character(body)
        return {"status": "updated", "character": profile.to_api_dict()}
    except KeyError as e:
        return JSONResponse(status_code=404, content={"detail": str(e)})
    except ValueError as e:
        return JSONResponse(status_code=422, content={"detail": str(e)})
    except Exception as e:
        logger.error("Failed to update character: %s", e, exc_info=True)
        return JSONResponse(status_code=500, content={"detail": str(e)})


# ── TTS Pacing Settings ─────────────────────────────────────────────────────


@app.get("/tts/models")
async def list_tts_models() -> list[dict]:
    """List available TTS voice models from the Style-Bert-VITS2 server.

    Queries the TTS Docker server's ``/models/info`` endpoint and returns
    a list of models with their available voice styles.  Returns an empty
    list if the TTS server is unreachable.
    """
    import httpx as _httpx
    from pathlib import Path as _Path

    from app.tts.bert_vits import SBV2_API_URL

    try:
        async with _httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{SBV2_API_URL}/models/info")
            resp.raise_for_status()
            models_info = resp.json()

        result: list[dict] = []
        if isinstance(models_info, dict):
            for _mid, minfo in models_info.items():
                if not isinstance(minfo, dict):
                    continue
                # Extract model name from model_path directory
                # model_path is like ".../jvnv-F1-jp/jvnv-F1-jp.safetensors"
                # SBV2's model_name parameter expects the directory name (e.g., "jvnv-F1-jp")
                model_path = minfo.get("model_path", "")
                model_name = _Path(model_path).parent.name if model_path else f"model_{_mid}"
                style2id = minfo.get("style2id", {})
                result.append({
                    "name": model_name,
                    "styles": list(style2id.keys()),
                })
        return result
    except Exception as e:
        logger.warning("Failed to fetch TTS models: %s", e)
        return []


@app.post("/tts/test")
async def test_tts(body: dict) -> dict:
    """Synthesize a test voice sample for character creation.

    Accepts the same parameters as the SBV2 ``/voice`` endpoint and returns
    base64-encoded WAV audio.  Calls the TTS server directly (does not use
    the global TTSEngine) so the model can be freely chosen.
    """
    import base64 as _base64
    from fastapi.responses import JSONResponse

    from app.tts.bert_vits import SBV2_API_URL

    text = body.get("text", "").strip()
    if not text:
        return JSONResponse(status_code=422, content={"detail": "Text is required"})

    model_name = body.get("model_name", "jvnv-F1-jp")
    style = body.get("style", "Neutral")
    sdp_ratio = max(0.0, min(1.0, float(body.get("sdp_ratio", 0.2))))
    length = max(0.5, min(2.0, float(body.get("length", 1.0))))
    style_weight = max(0.0, min(2.0, float(body.get("style_weight", 1.0))))

    try:
        import httpx as _httpx

        async with _httpx.AsyncClient(timeout=30.0) as client:
            resp = await _httpx.AsyncClient.get(
                client,
                f"{SBV2_API_URL}/voice",
                params={
                    "text": text,
                    "model_name": model_name,
                    "style": style,
                    "sdp_ratio": sdp_ratio,
                    "length": length,
                    "style_weight": style_weight,
                    "language": "JP",
                },
            )
            resp.raise_for_status()

        audio_b64 = _base64.b64encode(resp.content).decode("ascii")
        return {"audio": audio_b64}
    except Exception as e:
        logger.warning("TTS test synthesis failed: %s", e)
        return JSONResponse(
            status_code=502,
            content={"detail": f"TTS synthesis failed: {e}"},
        )


@app.get("/tts/pacing")
async def get_tts_pacing() -> dict:
    """Return current emotion modulation deltas."""
    from app.tts.emotion_modulation import _load_deltas
    deltas = _load_deltas()
    return {
        emotion: {
            "description": d.description,
            "length_add": d.length_add,
            "sdp_add": d.sdp_add,
            "style_mult": d.style_mult,
        }
        for emotion, d in deltas.items()
    }


@app.put("/tts/pacing")
async def update_tts_pacing(settings: dict[str, dict]) -> dict:
    """Update emotion modulation deltas and hot-reload.

    Accepts a dict keyed by emotion name, each with
    ``length_add``, ``sdp_add``, ``style_mult``.
    Writes to ``emotion_modulation.json`` and reloads.
    """
    import json
    from app.tts.emotion_modulation import reload_deltas, _JSON_PATH

    # Read existing JSON to preserve _comment fields
    try:
        existing = json.loads(_JSON_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        existing = {}

    # Merge updates — only touch known keys
    for emotion, vals in settings.items():
        if not isinstance(vals, dict):
            continue
        if emotion not in existing or not isinstance(existing.get(emotion), dict):
            existing[emotion] = {"description": ""}
        existing[emotion]["length_add"] = float(vals.get("length_add", 0.0))
        existing[emotion]["sdp_add"] = float(vals.get("sdp_add", 0.0))
        existing[emotion]["style_mult"] = float(vals.get("style_mult", 1.0))
        if "description" in vals:
            existing[emotion]["description"] = vals["description"]

    _JSON_PATH.write_text(json.dumps(existing, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    logger.info("TTS pacing settings updated — reloading deltas")

    # Hot-reload
    deltas = reload_deltas()
    return {
        "status": "saved",
        "emotions": list(deltas.keys()),
    }


# ── VRM Model endpoints ────────────────────────────────────────────────────


@app.get("/models")
async def list_vrm_models() -> list[dict]:
    """List VRM models that actually exist on disk.

    Scans ``frontend/public/vrm/`` for ``*.vrm`` files and enriches
    the results with metadata from ``models.json`` (display name,
    character associations).  Only files that exist are returned.
    """
    import json
    from pathlib import Path

    vrm_dir = Path(__file__).parent.parent.parent / "frontend" / "public" / "vrm"

    # Load manifest for optional metadata
    manifest_path = vrm_dir / "models.json"
    manifest_meta: dict[str, dict] = {}
    if manifest_path.exists():
        try:
            for entry in json.loads(manifest_path.read_text(encoding="utf-8")):
                manifest_meta[entry.get("file", "")] = entry
        except Exception:
            pass

    # Scan filesystem for actual .vrm files
    models: list[dict] = []
    for vrm_file in sorted(vrm_dir.glob("*.vrm")):
        filename = vrm_file.name
        meta = manifest_meta.get(filename, {})
        display_name = meta.get("name") or filename.replace(".vrm", "").replace("_", " ").replace("-", " ").title()
        models.append({
            "file": filename,
            "name": display_name,
            "characters": meta.get("characters", []),
            "size": vrm_file.stat().st_size,
        })

    return models


@app.get("/vrm/{filename:path}")
async def serve_vrm_file(filename: str):
    """Serve VRM model files with correct MIME type.

    Vite's dev server doesn't set Content-Type for .vrm files,
    causing Three.js GLTFLoader to fail. This endpoint serves them
    with the proper `model/gltf-binary` Content-Type.
    """
    from pathlib import Path

    from fastapi.responses import FileResponse, JSONResponse

    vrm_path = Path(__file__).parent.parent.parent / "frontend" / "public" / "vrm" / filename
    if not vrm_path.exists():
        return JSONResponse(status_code=404, content={"detail": f"VRM file not found: {filename}"})
    return FileResponse(
        vrm_path,
        media_type="model/gltf-binary",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.put("/characters/{character_id}/model")
async def update_character_model(character_id: str, body: dict) -> dict:
    """Update a character's default VRM model URL.

    Accepts: { "model_url": "/vrm/some_model.vrm" }
    Persists to the character's JSON file.
    """
    import json
    from pathlib import Path

    model_url = body.get("model_url")
    if not model_url:
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=400, content={"detail": "model_url is required"})

    if character_id not in CHARACTERS:
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=404, content={"detail": f"Unknown character: {character_id}"})

    # Find and update the character JSON file
    char_json_path = Path(__file__).parent / "characters" / f"{character_id}.json"
    if not char_json_path.exists():
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=404, content={"detail": f"Character file not found: {character_id}"})

    try:
        char_data = json.loads(char_json_path.read_text(encoding="utf-8"))
        if "vrm" not in char_data:
            char_data["vrm"] = {}
        char_data["vrm"]["model_url"] = model_url
        char_json_path.write_text(
            json.dumps(char_data, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

        # Reload the character in memory
        reloaded = CHARACTERS[character_id] = type(CHARACTERS[character_id])(
            char_data
        )
        CHARACTERS[character_id] = reloaded

        logger.info("Updated default model for %s → %s", character_id, model_url)
        return {"status": "saved", "character_id": character_id, "model_url": model_url}
    except Exception as e:
        logger.error("Failed to update character model: %s", e)
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=500, content={"detail": str(e)})


@app.post("/characters")
async def api_create_character(body: dict) -> dict:
    """Create a new character from the provided JSON data.

    Validates required fields, writes a JSON file, and registers
    the character in memory so it's immediately usable.
    """
    from fastapi.responses import JSONResponse

    try:
        profile = create_character(body)
        return {"status": "created", "character": profile.to_api_dict()}
    except ValueError as e:
        return JSONResponse(status_code=422, content={"detail": str(e)})
    except Exception as e:
        logger.error("Failed to create character: %s", e, exc_info=True)
        return JSONResponse(status_code=500, content={"detail": str(e)})


@app.post("/models/upload")
async def upload_vrm_model(file: UploadFile) -> dict:
    """Upload a VRM model file and register it in the manifest.

    Accepts multipart/form-data with a ``file`` field and optional ``name``.
    Saves to ``frontend/public/vrm/`` and appends to ``models.json``.
    """
    import json
    import re
    from pathlib import Path

    from fastapi.responses import JSONResponse

    if not file.filename or not file.filename.lower().endswith(".vrm"):
        return JSONResponse(status_code=400, content={"detail": "Only .vrm files are accepted"})

    # Sanitize filename: keep alphanumeric, hyphens, underscores, dots
    safe_name = re.sub(r"[^\w.\-]", "_", file.filename)
    # Avoid overwriting existing files
    vrm_dir = Path(__file__).parent.parent.parent / "frontend" / "public" / "vrm"
    vrm_dir.mkdir(parents=True, exist_ok=True)
    dest = vrm_dir / safe_name

    try:
        contents = await file.read()
        dest.write_bytes(contents)
        logger.info("Uploaded VRM model: %s (%d bytes)", safe_name, len(contents))
    except Exception as e:
        logger.error("Failed to save VRM file: %s", e)
        return JSONResponse(status_code=500, content={"detail": f"Failed to save file: {e}"})

    # Derive display name from filename or form field
    display_name = (
        safe_name.replace(".vrm", "").replace("_", " ").replace("-", " ").title()
    )

    # Update models.json manifest
    manifest_path = vrm_dir / "models.json"
    try:
        if manifest_path.exists():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        else:
            manifest = []

        # Avoid duplicate entries
        if not any(m.get("file") == safe_name for m in manifest):
            manifest.append({
                "file": safe_name,
                "name": display_name,
                "characters": [],
            })
            manifest_path.write_text(
                json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
            logger.info("Updated models.json with: %s", safe_name)
    except Exception as e:
        logger.warning("Failed to update models.json: %s", e)

    return {
        "status": "uploaded",
        "file": safe_name,
        "url": f"/vrm/{safe_name}",
        "name": display_name,
    }


# ── VRMA Animation endpoints ─────────────────────────────────────────────────


@app.get("/animations")
async def list_vrma_animations() -> list[dict]:
    """List VRMA animation files with manifest metadata.

    Scans ``frontend/public/animation_vrma/`` for ``*.vrma`` files and enriches
    the results with metadata from ``animations.json`` (display name, description).
    """
    import json as _json
    from pathlib import Path

    anim_dir = Path(__file__).parent.parent.parent / "frontend" / "public" / "animation_vrma"

    # Load manifest for metadata
    manifest_path = anim_dir / "animations.json"
    manifest_meta: dict[str, dict] = {}
    if manifest_path.exists():
        try:
            for entry in _json.loads(manifest_path.read_text(encoding="utf-8")):
                manifest_meta[entry.get("file", "")] = entry
        except Exception:
            pass

    # Scan filesystem for actual .vrma files
    animations: list[dict] = []
    for vrma_file in sorted(anim_dir.glob("*.vrma")):
        filename = vrma_file.name
        meta = manifest_meta.get(filename, {})
        animations.append({
            "file": filename,
            "id": meta.get("id", filename.replace(".vrma", "")),
            "name": meta.get("name") or filename.replace(".vrma", "").replace("_", " ").replace("-", " ").title(),
            "description": meta.get("description", ""),
            "size": vrma_file.stat().st_size,
        })

    return animations


@app.get("/animation/{filename:path}")
async def serve_vrma_file(filename: str):
    """Serve VRMA animation files with correct MIME type."""
    from pathlib import Path

    from fastapi.responses import FileResponse, JSONResponse

    vrma_path = Path(__file__).parent.parent.parent / "frontend" / "public" / "animation_vrma" / filename
    if not vrma_path.exists():
        return JSONResponse(status_code=404, content={"detail": f"VRMA file not found: {filename}"})
    return FileResponse(
        vrma_path,
        media_type="model/gltf-binary",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.post("/animations/upload")
async def upload_vrma_animation(file: UploadFile) -> dict:
    """Upload a VRMA animation file and register it in the manifest.

    Accepts multipart/form-data with a ``file`` field and optional ``name``/``description``.
    Saves to ``frontend/public/animation_vrma/`` and updates ``animations.json``.
    """
    import json as _json
    import re
    from pathlib import Path

    from fastapi.responses import JSONResponse

    if not file.filename or not file.filename.lower().endswith(".vrma"):
        return JSONResponse(status_code=400, content={"detail": "Only .vrma files are accepted"})

    # Sanitize filename
    safe_name = re.sub(r"[^\w.\-]", "_", file.filename)
    anim_dir = Path(__file__).parent.parent.parent / "frontend" / "public" / "animation_vrma"
    anim_dir.mkdir(parents=True, exist_ok=True)
    dest = anim_dir / safe_name

    try:
        contents = await file.read()
        dest.write_bytes(contents)
        logger.info("Uploaded VRMA animation: %s (%d bytes)", safe_name, len(contents))
    except Exception as e:
        logger.error("Failed to save VRMA file: %s", e)
        return JSONResponse(status_code=500, content={"detail": f"Failed to save file: {e}"})

    # Derive id and display name from filename
    anim_id = safe_name.replace(".vrma", "").lower().replace(" ", "_").replace("-", "_")
    display_name = safe_name.replace(".vrma", "").replace("_", " ").replace("-", " ").title()

    # Update animations.json manifest
    manifest_path = anim_dir / "animations.json"
    try:
        if manifest_path.exists():
            manifest = _json.loads(manifest_path.read_text(encoding="utf-8"))
        else:
            manifest = []

        if not any(m.get("file") == safe_name for m in manifest):
            manifest.append({
                "file": safe_name,
                "id": anim_id,
                "name": display_name,
                "description": "",
            })
            manifest_path.write_text(
                _json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
            logger.info("Updated animations.json with: %s", safe_name)
    except Exception as e:
        logger.warning("Failed to update animations.json: %s", e)

    return {
        "status": "uploaded",
        "file": safe_name,
        "id": anim_id,
        "name": display_name,
    }


@app.put("/animations/{animation_id}")
async def update_animation_metadata(animation_id: str, body: dict) -> dict:
    """Update an animation's display name and/or description in the manifest.

    Accepts: { "name": "New Name", "description": "When to use this animation." }
    Updates ``animations.json`` in place.
    """
    import json as _json
    from pathlib import Path

    from fastapi.responses import JSONResponse

    manifest_path = (
        Path(__file__).parent.parent.parent
        / "frontend" / "public" / "animation_vrma" / "animations.json"
    )
    if not manifest_path.exists():
        return JSONResponse(status_code=404, content={"detail": "animations.json not found"})

    try:
        manifest = _json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        return JSONResponse(status_code=500, content={"detail": "Failed to read animations.json"})

    # Find the entry by id
    entry = None
    for e in manifest:
        if e.get("id") == animation_id:
            entry = e
            break

    if entry is None:
        return JSONResponse(status_code=404, content={"detail": f"Animation '{animation_id}' not found"})

    # Update fields
    if "name" in body and body["name"]:
        entry["name"] = str(body["name"])
    if "description" in body:
        entry["description"] = str(body["description"])

    manifest_path.write_text(
        _json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    logger.info("Updated animation metadata: %s", animation_id)
    return {"status": "saved", "id": animation_id, "name": entry.get("name"), "description": entry.get("description")}


# ── Conversation REST endpoints ─────────────────────────────────────────────


@app.get("/conversations")
async def api_list_conversations() -> list[dict]:
    """List all conversations, newest first."""
    return list_conversations()


@app.get("/conversations/{conversation_id}")
async def api_get_conversation(conversation_id: str) -> dict | None:
    """Get a conversation with its messages."""
    conv = get_conversation(conversation_id)
    if conv is None:
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=404, content={"detail": "Conversation not found"})
    return conv


@app.delete("/conversations/{conversation_id}")
async def api_delete_conversation(conversation_id: str) -> dict:
    """Delete a conversation and all its messages."""
    deleted = delete_conversation(conversation_id)
    if not deleted:
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=404, content={"detail": "Conversation not found"})
    return {"status": "deleted", "id": conversation_id}


@app.get("/conversations/{conversation_id}/settings")
async def get_convo_settings(conversation_id: str) -> dict:
    from app.conversation.settings import get_response_style
    return {"response_style": get_response_style(conversation_id)}


@app.put("/conversations/{conversation_id}/settings")
async def put_convo_settings(conversation_id: str, body: dict) -> dict:
    from fastapi.responses import JSONResponse
    from app.conversation.settings import set_response_style, get_response_style
    try:
        if "response_style" in body:
            set_response_style(conversation_id, body["response_style"])
    except ValueError as e:
        return JSONResponse(status_code=422, content={"detail": str(e)})
    return {"status": "saved", "response_style": get_response_style(conversation_id)}


# ── User Info endpoints ──────────────────────────────────────────────────────


@app.get("/user-info")
async def get_user_info() -> dict:
    """Return the global default User Info."""
    from app.memory.user_info import get_global_user_info
    return {"fields": get_global_user_info()}


@app.put("/user-info")
async def put_user_info(body: dict) -> dict:
    """Set global default User Info fields. Body: {"fields": {key: value}}."""
    from fastapi.responses import JSONResponse
    from app.memory.user_info import USER_INFO_FIELDS, set_user_info, get_global_user_info

    fields = body.get("fields", {})
    for key, value in fields.items():
        if key not in USER_INFO_FIELDS:
            return JSONResponse(status_code=422, content={"detail": f"Unknown field: {key}"})
        set_user_info(key, value)
    return {"status": "saved", "fields": get_global_user_info()}


@app.get("/conversations/{conversation_id}/user-info")
async def get_convo_user_info(conversation_id: str) -> dict:
    """Return effective (merged) + raw per-conversation overrides."""
    from app.memory.user_info import get_effective_user_info, get_conversation_user_info
    return {
        "effective": get_effective_user_info(conversation_id),
        "overrides": get_conversation_user_info(conversation_id),
    }


@app.put("/conversations/{conversation_id}/user-info")
async def put_convo_user_info(conversation_id: str, body: dict) -> dict:
    """Set per-conversation User Info overrides. null value clears the override."""
    from fastapi.responses import JSONResponse
    from app.memory.user_info import (
        USER_INFO_FIELDS, set_user_info, clear_user_info_field, get_conversation_user_info,
    )

    fields = body.get("fields", {})
    for key, value in fields.items():
        if key not in USER_INFO_FIELDS:
            return JSONResponse(status_code=422, content={"detail": f"Unknown field: {key}"})
        if value is None:
            clear_user_info_field(key, conversation_id=conversation_id)
        else:
            set_user_info(key, value, conversation_id=conversation_id)
    return {"status": "saved", "overrides": get_conversation_user_info(conversation_id)}


# ── Document endpoints ───────────────────────────────────────────────────────

UPLOAD_DIR = Path(__file__).parent.parent / "data" / "uploads"
ALLOWED_DOC_TYPES = {"pdf", "docx", "txt", "md"}
MAX_UPLOAD_BYTES = 20 * 1024 * 1024   # 20 MB


@app.post("/documents")
async def upload_document(file: UploadFile) -> dict:
    """Upload a document; extraction+summarization run as a background task."""
    import re
    from fastapi.responses import JSONResponse

    if not file.filename:
        return JSONResponse(status_code=400, content={"detail": "Filename required"})
    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if ext not in ALLOWED_DOC_TYPES:
        return JSONResponse(status_code=400, content={"detail": f"Unsupported type: {ext}"})

    title = Path(file.filename).stem
    did = knowledge_store.create_document(
        filename=file.filename, title=title, doc_type=ext, category="other",
    )
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^\w.\-]", "_", file.filename)
    dest = UPLOAD_DIR / f"{did}_{safe}"
    contents = await file.read()
    if len(contents) > MAX_UPLOAD_BYTES:
        knowledge_store.delete_document(did)
        return JSONResponse(status_code=413, content={"detail": "File too large (max 20 MB)"})
    dest.write_bytes(contents)
    knowledge_store.update_document(did, file_path=str(dest))

    # Fire-and-forget processing (non-blocking)
    import asyncio
    asyncio.create_task(process_document(did))

    return {"status": "uploaded", "id": did, "filename": file.filename, "title": title}


@app.get("/documents")
async def list_documents_endpoint() -> dict:
    return {"documents": [d for d in knowledge_store.list_documents()]}


@app.get("/documents/{document_id}")
async def get_document_endpoint(document_id: int) -> dict:
    from fastapi.responses import JSONResponse
    doc = knowledge_store.get_document(document_id)
    if not doc:
        return JSONResponse(status_code=404, content={"detail": "Not found"})
    return doc


@app.delete("/documents/{document_id}")
async def delete_document_endpoint(document_id: int) -> dict:
    knowledge_store.delete_document(document_id)
    return {"status": "deleted", "id": document_id}


@app.put("/conversations/{conversation_id}/documents")
async def set_active_documents_endpoint(conversation_id: str, body: dict) -> dict:
    """Body: {"selections": [{"document_id":1,"retrieval_mode":"summary","enabled":true}, ...]}"""
    selections = body.get("selections", [])
    knowledge_store.set_active_documents(conversation_id, selections)
    return {"status": "saved", "active": knowledge_store.get_active_documents(conversation_id)}


@app.get("/conversations/{conversation_id}/documents")
async def get_active_documents_endpoint(conversation_id: str) -> dict:
    return {"active": knowledge_store.get_active_documents(conversation_id)}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    """WebSocket endpoint for real-time text/audio chat with TTS and character switching."""
    await websocket.accept()

    # Per-session state: character + conversation memory (no DB record until first chat)
    session = SessionState()

    logger.info("WebSocket client connected (default character: %s)", session.character.name)
    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")

            if msg_type == "text":
                logger.info("Text message [%s]: '%s'", session.character.id, str(data.get("text", ""))[:80])
                tts = get_tts_engine()
                use_agent = data.get("agent", False)
                await handle_text_chat(websocket, data["text"], session, tts_engine=tts, use_agent=use_agent)

            elif msg_type == "switch_character":
                character_id = data.get("character_id", "")
                new_char = session.switch_character(character_id)
                if new_char:
                    await websocket.send_json({
                        "type": "character_changed",
                        "character": new_char.to_api_dict(),
                    })
                    await websocket.send_json({
                        "type": "emotion_palette",
                        "emotions": session.vrm_palette,
                        "has_wink": session.vrm_has_wink,
                        "has_blink": session.vrm_has_blink,
                    })
                    logger.info("Character switched to: %s", new_char.name)
                else:
                    await websocket.send_json({
                        "type": "error",
                        "message": f"Unknown character: {character_id}",
                    })

            elif msg_type == "vrm_palette":
                session.vrm_palette = data.get("emotions", ["happy", "sad", "angry", "neutral"])
                session.vrm_has_wink = data.get("has_wink", False)
                session.vrm_has_blink = data.get("has_blink", False)
                # Send back the confirmed palette to frontend
                await websocket.send_json({
                    "type": "emotion_palette",
                    "emotions": session.vrm_palette,
                    "has_wink": session.vrm_has_wink,
                    "has_blink": session.vrm_has_blink,
                })

            elif msg_type == "get_characters":
                await websocket.send_json({
                    "type": "characters_list",
                    "characters": [c.to_api_dict() for c in CHARACTERS.values()],
                    "active": session.character.id,
                })

            elif msg_type == "clear_history":
                session.history.clear()
                logger.info("Conversation history cleared")
                await websocket.send_json({"type": "history_cleared"})

            elif msg_type == "new_conversation":
                # Save current conversation count before switching (if one exists)
                if session.conversation_created:
                    update_conversation_count(session.session_id, session.user_id)
                # Create fresh session state
                old_char_id = session.character.id
                session.history.clear()
                session.session_id = uuid.uuid4().hex[:16]
                # Restore character (stay on same character)
                session.character = CHARACTERS.get(old_char_id, CHARACTERS["hana"])
                # Create new conversation record (explicit user action)
                conv = create_conversation(session.session_id, session.character.id, session.user_id)
                session.conversation_created = True
                await websocket.send_json({
                    "type": "conversation_created",
                    "conversation_id": conv["id"],
                    "display_name": conv["display_name"],
                })
                logger.info("New conversation: %s", conv["display_name"])

            elif msg_type == "load_conversation":
                conversation_id = data.get("conversation_id", "")
                conv_data = get_conversation(conversation_id, session.user_id)
                if conv_data is None:
                    await websocket.send_json({
                        "type": "error",
                        "message": f"Conversation not found: {conversation_id}",
                    })
                    continue
                # Save current conversation count before switching (if one exists)
                if session.conversation_created:
                    update_conversation_count(session.session_id, session.user_id)
                # Switch to loaded conversation
                session.session_id = conversation_id
                session.conversation_created = True
                session.history.clear()
                # Switch character if different
                conv_char_id = conv_data["character_id"]
                if conv_char_id in CHARACTERS and conv_char_id != session.character.id:
                    session.character = CHARACTERS[conv_char_id]
                    await websocket.send_json({
                        "type": "character_changed",
                        "character": session.character.to_api_dict(),
                    })
                # Load messages into session history
                messages = conv_data.get("messages", [])
                for msg in messages[-20:]:
                    session.history.append({"role": msg["role"], "content": msg["content"]})
                # Send loaded messages to frontend
                await websocket.send_json({
                    "type": "conversation_loaded",
                    "conversation_id": conversation_id,
                    "display_name": conv_data["display_name"],
                    "character_id": conv_data["character_id"],
                    "messages": messages,
                })
                logger.info("Loaded conversation: %s (%d messages)",
                            conv_data["display_name"], len(messages))

            elif msg_type == "reset_session":
                # Reset session state after deleting active conversation
                session.session_id = uuid.uuid4().hex[:16]
                session.conversation_created = False
                session.history.clear()
                logger.info("Session reset — new session_id: %s", session.session_id[:8])

            else:
                logger.warning("Unknown message type: %s", msg_type)
                await websocket.send_json({
                    "type": "error",
                    "message": f"Unknown message type: {msg_type}",
                })
    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected [%s]", session.character.id)
        # Only finalize if a conversation was actually created
        if session.conversation_created:
            try:
                update_conversation_count(session.session_id, session.user_id)
                await finalize_session(session.session_id, session.user_id)
            except Exception as e:
                logger.warning("Failed to finalize session %s: %s", session.session_id[:8], e)
    except RuntimeError:
        # "WebSocket is not connected" from receive_json() after client disconnected
        logger.info("WebSocket client disconnected [%s]", session.character.id)
        if session.conversation_created:
            try:
                update_conversation_count(session.session_id, session.user_id)
                await finalize_session(session.session_id, session.user_id)
            except Exception as e:
                logger.warning("Failed to finalize session %s: %s", session.session_id[:8], e)
    except Exception as e:
        logger.error("WebSocket error: %s", e, exc_info=True)


if __name__ == "__main__":
    import os

    import uvicorn

    port = int(os.getenv("VITE_BACKEND_PORT", "8000"))
    logger.info("Starting Lachesis AI on port %d", port)
    uvicorn.run("app.main:app", host="0.0.0.0", port=port, reload=True)
