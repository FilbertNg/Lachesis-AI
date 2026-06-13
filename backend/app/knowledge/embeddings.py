"""Text embeddings: Gemini primary, optional local fallback, else raise.

Gemini embedding is verified at first use; on failure we try a local
sentence-transformers model (if installed), then raise so callers can
degrade to summary-only.
"""

from __future__ import annotations

import logging
import os

logger = logging.getLogger(__name__)

# gemini-embedding-001 is deprecated in current langchain-google docs;
# gemini-embedding-2-preview is the recommended successor.
GEMINI_EMBED_MODEL = "gemini-embedding-2-preview"
_embedding_backend: str | None = None  # cached decision: "gemini" | "local"


def _embed_via_gemini(texts: list[str]) -> list[list[float]]:
    """Embed a batch via langchain-google-genai. Raises on failure."""
    from langchain_google_genai import GoogleGenerativeAIEmbeddings

    emb = GoogleGenerativeAIEmbeddings(
        model=f"models/{GEMINI_EMBED_MODEL}",
        google_api_key=os.getenv("GOOGLE_API_KEY"),
    )
    # embed_documents returns one vector per input
    return [list(map(float, v)) for v in emb.embed_documents(texts)]


def _embed_via_local(texts: list[str]) -> list[list[float]]:
    """Optional offline fallback. Only used if sentence-transformers installed."""
    from sentence_transformers import SentenceTransformer  # type: ignore

    model = SentenceTransformer("all-MiniLM-L6-v2")
    return [list(map(float, v)) for v in model.encode(texts).tolist()]


def _embed_batch(texts: list[str]) -> list[list[float]]:
    """Embed with cached backend selection. Raises if no backend works."""
    global _embedding_backend
    if _embedding_backend is None or _embedding_backend == "gemini":
        try:
            vecs = _embed_via_gemini(texts)
            _embedding_backend = "gemini"
            return vecs
        except Exception as e:
            logger.warning("Gemini embedding failed (%s); trying local fallback", e)
            _embedding_backend = "local-attempt"
    if _embedding_backend in ("local", "local-attempt"):
        try:
            vecs = _embed_via_local(texts)
            _embedding_backend = "local"
            return vecs
        except Exception as e:
            logger.error("Local embedding unavailable: %s", e)
            _embedding_backend = None
    raise RuntimeError("No embedding backend available (Gemini failed and no local model)")


def embed_texts(texts: list[str]) -> list[list[float]]:
    if not texts:
        return []
    return _embed_batch(texts)


def embed_text(text: str) -> list[float]:
    return embed_texts([text])[0]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    import numpy as np

    va, vb = np.array(a), np.array(b)
    na, nb = np.linalg.norm(va), np.linalg.norm(vb)
    if na == 0 or nb == 0:
        return 0.0
    return float(np.dot(va, vb) / (na * nb))
