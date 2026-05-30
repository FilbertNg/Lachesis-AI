# TTS Docker Investigation Findings

**Date:** 2026-05-30
**Status:** Investigated, fixes pending

---

## Summary of Issues

| Issue | Detail |
|-------|--------|
| **Container crash loop** | `ValueError: torch <2.6 blocked by transformers due to CVE-2025-32434` |
| **Image size** | **19.5 GB** (confirmed via `docker images`) |
| **Build time** | ~10 minutes per build |

---

## 1. Runtime Error (Container Crash Loop)

**Container:** `lachesis_ai-tts-1` — Status: `Restarting (1)` in a loop

**Root cause:** The `transformers` library (installed without version pin) pulled a version that now **blocks `torch.load()` for PyTorch < 2.6** due to CVE-2025-32434.

```
ValueError: Due to a serious vulnerability issue in `torch.load`, even with
`weights_only=True`, we now require users to upgrade torch to at least v2.6
in order to use the function. This version restriction does not apply when
loading files with safetensors.
See: https://nvd.nist.gov/detail/CVE-2025-32434
```

**The catch-22:**
- The Dockerfile pins `torch<2.4` (line 33) because Style-Bert-VITS2 models are incompatible with newer PyTorch.
- The `transformers` library (`transformers<5` in requirements-tts.txt) resolved to a recent version that enforces torch >= 2.6.
- The BERT models use `pytorch_model.bin` format (not safetensors), which triggers `torch.load()`.

**Stack trace location:**
- `server_fastapi.py:103` → `bert_models.load_model(Languages.JP, device_map=device)`
- Tries to load `ku-nlp/deberta-v2-large-japanese-char-wwm` from `bert/` directory
- `AutoModelForMaskedLM.from_pretrained()` → calls `torch.load()` → blocked

**Fix options:**
1. **Pin `transformers` to a version before the torch check was added** (e.g., `transformers<4.49`). This avoids upgrading torch.
2. **Convert BERT models to safetensors format** and use them instead of `pytorch_model.bin`.
3. **Set environment variable** `TRANSFORMERS_NO_ADVISORY_WARNINGS=1` or patch the check (not recommended).

---

## 2. Image Size Breakdown (~19.5 GB)

| Component | Estimated Size | Source |
|-----------|---------------|--------|
| Base image `nvidia/cuda:11.8.0-cudnn8-runtime-ubuntu22.04` | ~4.0 GB | Docker Hub |
| PyTorch 2.1.2 + CUDA 11.8 | ~3.5 GB | pip install |
| Other pip packages (onnxruntime-gpu, scipy, etc.) | ~2.0 GB | pip install |
| **BERT models (copied via `COPY . /app/`)** | **5.3 GB** | Local `bert/` dir |
| **Voice models (copied via `COPY . /app/`)** | **1.5 GB** | Local `model_assets/` dir |
| Pretrained JP models | 463 MB | Local `pretrained_jp_extra/` dir |
| Pretrained base models | 405 MB | Local `pretrained/` dir |
| SLM model | 361 MB | Local `slm/` dir |
| Ubuntu system packages + misc | ~2.0 GB | apt + overhead |
| **Total** | **~19.5 GB** | |

### Why so big?

**The `.dockerignore` does NOT exclude model directories that get copied into the image.**

The current `.dockerignore` excludes `.git/`, `Data/`, `docs/`, `*.md` — but does NOT exclude:
- `bert/` — **5.3 GB** of BERT model files (pytorch_model.bin, ONNX models)
- `pretrained/` — 405 MB (training pretrained models, NOT needed for inference)
- `pretrained_jp_extra/` — 463 MB (training pretrained models, NOT needed for inference)
- `slm/` — 361 MB (speech language model for training, NOT needed for inference)

**Double-bloat problem:**
1. These files are sent as **build context** to the Docker daemon (slow upload on Windows).
2. They are then **copied into the image** via `COPY . /app/`.
3. Then `RUN python initialize.py --skip_default_models` runs and sees the files already exist, so it skips downloading — but the files are ALREADY in the image from step 2.
4. The `initialize.py` step is supposed to download models during build, but since local files exist, they just get duplicated.

### BERT model detail (5.3 GB):
| Model | Size | Format |
|-------|------|--------|
| `deberta-v2-large-japanese-char-wwm` | 1.3 GB | pytorch_model.bin |
| `chinese-roberta-wwm-ext-large` | 1.3 GB | pytorch_model.bin |
| `deberta-v3-large` | 845 MB | pytorch_model.bin |
| `deberta-v3-large-onnx` | 835 MB | model_fp16.onnx |
| `deberta-v2-large-japanese-char-wwm-onnx` | 624 MB | model_fp16.onnx |
| `chinese-roberta-wwm-ext-large-onnx` | 572 MB | model_fp16.onnx |

Note: ONNX BERT models are NOT loaded by default (only loaded with `--preload_onnx_bert` flag which is not set). They could be excluded.

---

## 3. Slow Build Time (~10 min)

| Phase | Estimated Time | Cause |
|-------|---------------|-------|
| Build context upload | ~3-4 min | Sending ~8 GB of local model files to Docker daemon |
| `pip install torch` | ~2-3 min | Downloading ~3.5 GB PyTorch wheel |
| `pip install requirements` | ~1-2 min | Other Python packages |
| `COPY . /app/` | ~1-2 min | Writing ~8 GB to image layer |
| `initialize.py` | ~30 sec | Skips most downloads (files exist) |
| **Total** | **~10 min** | |

**The biggest bottleneck is the build context.** Even though `.dockerignore` excludes `.git/` and `Data/`, the 8 GB of model files in `bert/`, `model_assets/`, `pretrained/`, `pretrained_jp_extra/`, and `slm/` are all sent to the Docker daemon.

---

## 4. Recommended Fixes

### Fix A: Runtime Error (CRITICAL — container won't start)
- Pin `transformers` to `<4.49` in `requirements-tts.txt` to avoid the torch version check.
- This keeps torch<2.4 (required for model compatibility) while allowing BERT model loading.

### Fix B: Image Size (HIGH — 19.5 GB → ~8-9 GB)
1. Add `bert/`, `pretrained/`, `pretrained_jp_extra/`, `slm/` to `.dockerignore`.
   - These are downloaded by `initialize.py` during build — no need to copy local copies.
   - Exception: if `initialize.py` is slow to download, keep model_assets but exclude training models.
2. Use **multi-stage build** to separate pip install from model download.
3. Alternatively, **mount model directories as volumes** at runtime (like `model_assets` already is).

### Fix C: Build Time (HIGH — 10 min → ~3-4 min)
1. Exclude model dirs from build context (same as Fix B) — eliminates 3-4 min context upload.
2. Better layer caching — the `COPY . /app/` invalidates all layers on any source change.

### Fix D: Architecture Improvement (MEDIUM)
- Consider using `safetensors` format for BERT models instead of `pytorch_model.bin`.
  - This would also solve the torch version check issue.
  - The ONNX models already use fp16 format (smaller), but aren't loaded by default.

---

## 5. Build Test Log

| # | Date | Action | Image Size | Build Time | Result |
|---|------|--------|-----------|------------|--------|
| 1 | 2026-05-30 23:12 | Original build | 19.5 GB | ~10 min | Crash loop (transformers torch check) |

---

## Files Analyzed

- `tts-server/Dockerfile` — Main inference Dockerfile
- `tts-server/.dockerignore` — Missing critical exclusions
- `tts-server/requirements-tts.txt` — `transformers<5` too loose
- `tts-server/initialize.py` — Model download script
- `tts-server/server_fastapi.py` — FastAPI server (crash at line 103)
- `tts-server/bert/bert_models.json` — BERT model registry
- `tts-server/config.yml` — Server configuration
- `docker-compose.yml` — Container orchestration
