# TTS Docker Investigation Findings

**Date:** 2026-05-30 (updated 2026-05-31)
**Status:** ✅ **FIXED** — Container running, all 3 issues addressed

---

## Summary of Issues → Fixes → Results

| Issue | Before | After | Fix Applied |
|-------|--------|-------|-------------|
| **Container crash loop** | `ValueError: torch<2.6 blocked` | ✅ Running, API responding | Pin `transformers>=4.40,<4.49` |
| **Image size** | **19.5 GB** | **18.2 GB** (-1.3 GB) | Exclude training models + BERT weights from context |
| **Build context** | **~8 GB** sent to daemon | **~25 MB** sent to daemon | `.dockerignore` surgical exclusions |
| **Build time** | ~10 min (mostly context upload) | ~14 min (mostly model download) | Context instant; models download from HuggingFace |

> **Note on build time:** Build time didn't decrease because models are now downloaded from HuggingFace during `initialize.py` (~6 min) vs previously being copied from local (~4 min). The tradeoff: build context is tiny (25 MB vs 8 GB), but network download adds time. On rebuilds with cached pip layers, only the model download layer re-runs.

---

## 1. Runtime Error (Container Crash Loop) — ✅ FIXED

**Container:** `lachesis_ai-tts-1` — Was: `Restarting (1)` in a loop → Now: `Up` and healthy

**Root cause:** The `transformers` library (`transformers<5`) resolved to a version that **blocks `torch.load()` for PyTorch < 2.6** due to CVE-2025-32434.

```
ValueError: Due to a serious vulnerability issue in `torch.load`, even with
`weights_only=True`, we now require users to upgrade torch to at least v2.6
See: https://nvd.nist.gov/detail/CVE-2025-32434
```

**The catch-22:**
- Dockerfile pins `torch<2.4` (Style-Bert-VITS2 model compatibility)
- `transformers<5` pulled a recent version enforcing torch >= 2.6
- BERT models use `pytorch_model.bin` format → triggers `torch.load()` → blocked

**Fix applied:** Pin `transformers>=4.40,<4.49` in `requirements-tts.txt`
- Version 4.48.3 installed — before the torch safety gate was added
- Keeps torch<2.4, allows BERT model loading

**Verification:** Server log shows:
```
Loaded the JP BERT model from /app/bert/deberta-v2-large-japanese-char-wwm (4.33s)
Loaded the JP BERT tokenizer from /app/bert/deberta-v2-large-japanese-char-wwm
server listen: http://127.0.0.1:5000
```

---

## 2. Image Size — ✅ IMPROVED (19.5 GB → 18.2 GB)

| Component | Size | Still in image? |
|-----------|------|-----------------|
| Base image `nvidia/cuda:11.8.0-cudnn8-runtime-ubuntu22.04` | ~4.0 GB | Yes (unavoidable) |
| PyTorch 2.3.1 + CUDA 11.8 | ~3.5 GB | Yes (unavoidable) |
| Other pip packages | ~2.0 GB | Yes (unavoidable) |
| BERT models (downloaded by initialize.py) | ~5.3 GB | Yes (needed for inference) |
| Voice models (downloaded by initialize.py) | ~1.5 GB | Yes (needed for inference) |
| ~~Pretrained JP models~~ | ~~463 MB~~ | **REMOVED** (training only) |
| ~~Pretrained base models~~ | ~~405 MB~~ | **REMOVED** (training only) |
| ~~SLM model~~ | ~~361 MB~~ | **REMOVED** (training only) |
| System packages + misc | ~2.0 GB | Yes |
| **Total** | **~18.2 GB** | |

### What was excluded via `.dockerignore`:

| Pattern | What it excludes | Size saved |
|---------|-----------------|------------|
| `bert/**/pytorch_model.bin` | BERT PyTorch weights (downloaded by initialize.py) | ~3.5 GB from context |
| `bert/**/model_fp16.onnx` | BERT ONNX weights (downloaded by initialize.py) | ~1.8 GB from context |
| `bert/**/.cache/` | HuggingFace download cache | variable |
| `model_assets/` | Voice models (downloaded by initialize.py) | ~1.5 GB from context |
| `pretrained/` | Training pretrained models | 405 MB |
| `pretrained_jp_extra/` | JP Extra training models | 463 MB |
| `slm/` | Speech language model (training) | 361 MB |

**Key insight:** BERT weight files are excluded from build context (25 MB context vs 8 GB) but still downloaded into the image by `initialize.py`. The ~1.3 GB savings come from removing training-only models entirely.

### Further size optimization opportunities (not yet applied):
- Exclude ONNX BERT variants from `bert_models.json` (not loaded by default, saves ~2 GB in image)
- Use a smaller CUDA base image (e.g., `runtime-ubuntu22.04` → not easily avoidable)
- Multi-stage build to avoid pip cache layers

---

## 3. Build Context & Build Time — ✅ FIXED

### Before:
| Phase | Time | Cause |
|-------|------|-------|
| Build context upload | ~3-4 min | Sending ~8 GB to Docker daemon |
| `pip install` | ~3 min | PyTorch + packages |
| `COPY . /app/` | ~1-2 min | Writing ~8 GB to image |
| `initialize.py` | ~30 sec | Skips (files exist locally) |
| **Total** | **~10 min** | |

### After:
| Phase | Time | Cause |
|-------|------|-------|
| Build context upload | **<1 sec** | Only ~25 MB sent |
| `pip install` | ~2 min | PyTorch + packages |
| `COPY . /app/` | **<1 sec** | Only ~25 MB to write |
| `initialize.py --only_infer` | **~6 min** | Downloads BERT + voice models from HuggingFace |
| Image export | ~37 sec | Layer writing |
| **Total** | **~14 min** | |

**Tradeoff:** Total build time increased (~10 → ~14 min) because models download from HuggingFace instead of being copied from local. But:
- Build context is instant (no more 8 GB upload)
- Future rebuilds with only code changes benefit from layer caching
- No dependency on local model files being present

---

## 4. Files Changed

| File | Change | Why |
|------|--------|-----|
| `tts-server/.dockerignore` | Added surgical exclusions for BERT weights, training models, voice models | Reduce build context from 8 GB → 25 MB |
| `tts-server/requirements-tts.txt` | `transformers<5` → `transformers>=4.40,<4.49` | Fix CVE-2025-32434 torch.load block |
| `tts-server/Dockerfile` | `--skip_default_models` → `--only_infer` | Download only inference models, skip training models |

---

## 5. Build Test Log

| # | Date | Action | Image Size | Build Time | Result |
|---|------|--------|-----------|------------|--------|
| 1 | 2026-05-30 23:12 | Original build (before fix) | 19.5 GB | ~10 min | ❌ Crash loop (transformers torch check) |
| 2 | 2026-05-30 23:45 | Attempt 1 (bert/ fully excluded) | — | ~6 min | ❌ Build failed: `FileNotFoundError: bert/bert_models.json` |
| 3 | 2026-05-31 00:03 | Attempt 2 (surgical .dockerignore) | **18.2 GB** | ~14 min | ✅ **Container running, API healthy** |

---

## 6. Further Optimization Opportunities

### High impact:
- **Exclude ONNX BERT models from download:** Only JP BERT (`pytorch_model.bin`) is loaded at runtime. The ONNX variants and EN/ZH models add ~3.5 GB but are unused. Could modify `bert_models.json` or `initialize.py` to skip them.
- **Multi-stage build:** Separate pip install from model download to improve layer caching.

### Medium impact:
- **Convert BERT models to safetensors:** Would eliminate the torch.load vulnerability concern entirely and allow upgrading transformers freely.
- **Runtime model download instead of build-time:** Move `initialize.py` to container entrypoint so models are downloaded on first run (not baked into image). Would reduce image to ~9.5 GB.

### Low impact:
- **Use `python:3.10-slim` base + CUDA runtime wheels** instead of nvidia/cuda base (smaller base but more complex setup).

---

## Files Analyzed

- `tts-server/Dockerfile` — Main inference Dockerfile
- `tts-server/.dockerignore` — Now with surgical exclusions
- `tts-server/requirements-tts.txt` — Now with pinned transformers
- `tts-server/initialize.py` — Model download script
- `tts-server/server_fastapi.py` — FastAPI server
- `tts-server/bert/bert_models.json` — BERT model registry
- `tts-server/config.yml` — Server configuration
- `docker-compose.yml` — Container orchestration
