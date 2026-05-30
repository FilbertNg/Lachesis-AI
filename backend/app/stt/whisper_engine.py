"""Faster-Whisper STT engine for voice transcription.

Uses CTranslate2 backend with int8 quantization for efficient
GPU inference on RTX 4060 (8 GB VRAM).
"""

from __future__ import annotations

import io
import logging
import os
import sys
from pathlib import Path
from typing import TYPE_CHECKING

import numpy as np
from faster_whisper import WhisperModel

if TYPE_CHECKING:
    pass

logger = logging.getLogger(__name__)


def _ensure_cuda_dlls_on_path() -> None:
    """Add NVIDIA CUDA DLLs from pip packages to PATH (Windows).

    The nvidia-cublas-cu12 etc. packages install DLLs under
    site-packages/nvidia/cublas/bin/ but CTranslate2 can't find them
    unless they're on the system PATH. This mirrors what PyTorch does.
    """
    if sys.platform != "win32":
        return

    import importlib

    for pkg_name in ("nvidia.cublas", "nvidia.cuda_nvrtc"):
        try:
            mod = importlib.import_module(pkg_name)
            # Namespace packages have __path__ but __file__ may be None
            pkg_path = getattr(mod, "__path__", None)
            if not pkg_path:
                continue
            bin_dir = Path(list(pkg_path)[0]) / "bin"
            if bin_dir.is_dir() and str(bin_dir) not in os.environ.get("PATH", ""):
                os.add_dll_directory(str(bin_dir))
                os.environ["PATH"] = str(bin_dir) + os.pathsep + os.environ.get("PATH", "")
                logger.debug("Added CUDA DLL dir: %s", bin_dir)
        except (ImportError, AttributeError, OSError):
            pass


# Ensure CUDA DLLs are findable before any GPU inference
_ensure_cuda_dlls_on_path()


class WhisperEngine:
    """Speech-to-text engine using faster-whisper with CTranslate2 backend."""

    @staticmethod
    def _detect_device() -> str:
        """Try CUDA, fall back to CPU if runtime libraries are missing."""
        try:
            import ctranslate2
            if ctranslate2.get_cuda_device_count() > 0:
                logger.info("CUDA device detected — using GPU for STT")
                return "cuda"
        except Exception:
            pass

        logger.warning(
            "CUDA not available (missing runtime libraries or no GPU). "
            "STT will use CPU — slower but functional. "
            "Install CUDA 12 runtime or set WHISPER_DEVICE=cuda to enable GPU."
        )
        return "cpu"

    def __init__(
        self,
        model_size: str | None = None,
        device: str | None = None,
        compute_type: str | None = None,
    ) -> None:
        model_size = model_size or os.getenv("WHISPER_MODEL_SIZE", "medium")
        compute_type = compute_type or os.getenv("WHISPER_COMPUTE_TYPE", "int8")
        device = device or os.getenv("WHISPER_DEVICE")

        # Auto-detect: try CUDA first, fall back to CPU if libraries are missing
        if device is None:
            device = self._detect_device()

        # Adjust compute type for CPU
        if device == "cpu" and compute_type == "int8":
            compute_type = "int8"  # int8 works on CPU too

        logger.info(
            "Loading Whisper model: size=%s, device=%s, compute_type=%s",
            model_size,
            device,
            compute_type,
        )

        self.model = WhisperModel(
            model_size,
            device=device,
            compute_type=compute_type,
        )
        self._model_size = model_size
        logger.info("Whisper model '%s' loaded successfully on %s", model_size, device)

    def transcribe(
        self,
        audio_np: np.ndarray,
        sample_rate: int = 16000,
        language: str | None = None,
    ) -> str:
        """Transcribe audio numpy array to text.

        Args:
            audio_np: Audio data as float32 numpy array (mono, normalized to [-1, 1]).
            sample_rate: Sample rate of the audio (must be 16kHz for Whisper).
            language: Language code hint (None = auto-detect).

        Returns:
            Transcribed text string.
        """
        segments, info = self.model.transcribe(
            audio_np,
            language=language,
            beam_size=5,
            vad_filter=True,
            vad_parameters=dict(
                min_silence_duration_ms=500,
                threshold=0.5,
            ),
        )

        text = " ".join(seg.text.strip() for seg in segments)
        logger.debug(
            "Transcribed: language=%s, duration=%.1fs, text='%s'",
            info.language,
            info.duration,
            text[:100],
        )
        return text

    def transcribe_bytes(
        self,
        audio_bytes: bytes,
        sample_rate: int = 16000,
        language: str | None = None,
    ) -> str:
        """Transcribe raw audio bytes to text.

        Accepts raw PCM float32 bytes or WAV bytes.

        Args:
            audio_bytes: Raw audio bytes (float32 PCM or WAV format).
            sample_rate: Sample rate (only used if raw PCM).
            language: Language code hint.

        Returns:
            Transcribed text string.
        """
        # Try to parse as WAV first
        try:
            import wave

            with io.BytesIO(audio_bytes) as buf:
                with wave.open(buf, "rb") as wf:
                    frames = wf.readframes(wf.getnframes())
                    sr = wf.getframerate()
                    n_channels = wf.getnchannels()
                    sample_width = wf.getsampwidth()

                    # Convert to float32 numpy array
                    if sample_width == 2:
                        audio_np = np.frombuffer(frames, dtype=np.int16).astype(
                            np.float32
                        ) / 32768.0
                    elif sample_width == 4:
                        audio_np = np.frombuffer(frames, dtype=np.int32).astype(
                            np.float32
                        ) / 2147483648.0
                    else:
                        audio_np = np.frombuffer(frames, dtype=np.float32)

                    # Convert stereo to mono
                    if n_channels > 1:
                        audio_np = audio_np.reshape(-1, n_channels).mean(axis=1)

                    return self.transcribe(audio_np, sample_rate=sr, language=language)

        except (wave.Error, EOFError):
            pass

        # Fallback: treat as raw float32 PCM
        audio_np = np.frombuffer(audio_bytes, dtype=np.float32)
        return self.transcribe(audio_np, sample_rate=sample_rate, language=language)
