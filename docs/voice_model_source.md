# Voice Model Sources — Style-Bert-VITS2 JP Extra

> How to find, download, and install community voice models for Lachesis AI's TTS.

**Last updated**: 2026-06-11

## What You Need

Style-Bert-VITS2 voice models are **`.safetensors`** files (NOT `.pth` or `.onnx`).
Your Docker container runs the **JP Extra** variant, so always look for **JP-Extra** models — they support the full emotion style set (Happy, Sad, Angry, Surprise, etc.) that your characters use.

A valid model folder contains:

```
model_name/
  ├── config.json              # Model configuration
  ├── model_name.safetensors   # Voice weights (the actual model)
  ├── model_name.json          # Style/name metadata (optional)
  └── ...
```

## Community Sources

### 🎯 Primary Sources

| Source | Description | Link |
|--------|-------------|------|
| **itoolsjp Voice Assets** | Curated collection of many community voices, updated regularly | https://huggingface.co/itoolsjp/Style-Bert-VITS2-Voice-Assets |
| **Mofa-Xingche Girl Models** | 5 Japanese multi-speaker voices, 26 emotion styles | https://huggingface.co/Mofa-Xingche/girl-style-bert-vits2-JPExtra-models |
| **HuggingFace Bert-VITS Search** | Browse ALL community models on HuggingFace | https://huggingface.co/models?sort=modified&search=bert+vits |

### 🔧 Official / Base Models

| Source | Description | Link |
|--------|-------------|------|
| **Official JP Extra Base** | Base model for fine-tuning (not a character voice by itself) | https://huggingface.co/litagin/Style-Bert-VITS2-2.0-base-JP-Extra |
| **Official GitHub** | Style-Bert-VITS2 source code, training scripts, docs | https://github.com/litagin02/Style-Bert-VITS2 |

### 🎮 Character / Fandom Voices

| Source | Description | Link |
|--------|-------------|------|
| **Hololive VTuber Voices** | Hololive character voices via Replicate | https://replicate.com/zsxkib/hololive-style-bert-vits2 |
| **HuggingFace Search Tips** | Try searching: `style-bert-vits2 anime`, `style-bert-vits2 game`, `style-bert-vits2 JP` | https://huggingface.co/models |

## How to Download

### From HuggingFace

1. Browse to a model page (e.g., itoolsjp link above)
2. Click **"Files and versions"** tab
3. Download the entire model folder (or at minimum: `.safetensors` + `config.json`)
4. Save it locally, e.g., `~/Downloads/my-voice-model/`

### Using `huggingface-cli` (optional, faster for large models)

```bash
pip install huggingface-hub
huggingface-cli download itoolsjp/Style-Bert-VITS2-Voice-Assets --include "model_name/*" --local-dir ./downloaded-voices/
```

## How to Install

### Step 1: Copy Model into Docker Container

First, find your running TTS container name:

```bash
docker ps | grep tts
```

Then copy the model folder into the container's `model_assets/` directory:

```bash
docker cp ./my-voice-model/ <container-name>:/app/model_assets/my-voice-model/
```

**Example:**

```bash
docker cp ./sparkle-hsr-jp/ lachesis-tts-1:/app/model_assets/sparkle-hsr-jp/
```

### Step 2: Hot-Reload (No Restart Needed)

```bash
curl -X POST http://localhost:5000/models/refresh
```

### Step 3: Verify It Loaded

```bash
curl http://localhost:5000/models/info | python -m json.tool
```

You should see your new model listed with its styles.

### Step 4: Assign to a Character

Edit the character's JSON file in `backend/app/characters/`:

```json
{
  "tts": {
    "model_name": "my-voice-model",
    "sdp_ratio": 0.2,
    "length": 1.0,
    "style_weight": 1.0
  }
}
```

Restart the backend for the change to take effect.

## Troubleshooting

| Problem | Cause | Fix |
|---------|-------|-----|
| Model not appearing in `/models/info` | Missing `config.json` | Ensure config.json is in the model folder |
| No emotion styles (only Neutral) | Model is not JP-Extra variant | Use only JP-Extra trained models |
| 422 error when synthesizing | Style name doesn't exist for this model | Check `/models/info` for available styles; fallback to "Neutral" |
| Poor audio quality | Model trained on too little data | Try a different model with more training data |
| Container can't find model | Wrong path in docker cp | Path must be under `/app/model_assets/<model_name>/` |

## Creating Your Own Voice Model

If no community model fits your needs, you can train one:

1. **Collect audio**: 5–30 minutes of clean mono audio (WAV, 44.1kHz) of the target voice
2. **Prepare data**: Use Style-Bert-VITS2's `preprocess.py` script
3. **Train**: Run `train_ms.py` (30 min – 4 hours on GPU depending on data size)
4. **Export**: The trained `.safetensors` goes into `model_assets/`

Full training guide: https://github.com/litagin02/Style-Bert-VITS2/blob/main/docs/USAGE.md

## RVC vs Style-Bert-VITS2 Models

These are **different systems** and their model files are **not interchangeable**:

| | Style-Bert-VITS2 (this project) | RVC |
|---|---|---|
| **Input** | Text → Audio | Audio → Audio (voice swap) |
| **Model format** | `.safetensors` + `config.json` | `.pth` + `.index` |
| **Use** | Generate speech from scratch | Convert existing audio to target voice |
| **Our TTS server** | ✅ Compatible | ❌ Not compatible |

If you only have RVC model files (`.pth` + `.index`), you would need to either:
1. Use RVC as a post-processing step (SBV2 generates audio → RVC converts voice)
2. Generate training data with RVC, then train a new SBV2 model from that data
