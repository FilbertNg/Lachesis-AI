"""Split extracted text into overlapping word chunks for embedding."""

from __future__ import annotations


def chunk_text(text: str, target_words: int = 500, overlap_words: int = 75) -> list[str]:
    """Word-based chunking with overlap. Returns [] for empty input."""
    words = text.split()
    if not words:
        return []
    chunks: list[str] = []
    step = max(1, target_words - overlap_words)
    for start in range(0, len(words), step):
        chunk = words[start : start + target_words]
        chunks.append(" ".join(chunk))
        if start + target_words >= len(words):
            break
    return chunks
