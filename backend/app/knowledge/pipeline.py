"""Background document processing: extract → summarize → store."""

from __future__ import annotations

import logging

from app.knowledge.chunk import chunk_text
from app.knowledge.embeddings import embed_texts
from app.knowledge.extract import extract_text
from app.knowledge.summarize import summarize_content
from app.knowledge.store import get_document, store_chunks, update_document

logger = logging.getLogger(__name__)


async def process_document(document_id: int) -> None:
    """Extract text, summarize, and mark the document ready (or failed)."""
    doc = get_document(document_id)
    if not doc:
        logger.warning("process_document: document %s not found", document_id)
        return

    try:
        content, section_map = extract_text(doc["file_path"], doc["doc_type"])
        if len(content.strip()) < 50:
            raise ValueError("Extracted text too short (possible empty/scan-only document)")
        summary, summary_sections = await summarize_content(content, doc["title"])
        sections = summary_sections or section_map

        # Chunk + embed (best-effort; rag mode degrades to summary-only if this fails)
        chunks = chunk_text(content)
        embeddings = None
        if chunks:
            try:
                embeddings = embed_texts(chunks)
            except Exception as e:
                logger.warning("Embedding failed for doc %s — rag disabled, summary-only: %s", document_id, e)
                embeddings = None

        store_chunks(document_id, chunks, embeddings)

        update_document(
            document_id,
            content=content,
            summary=summary,
            section_map=sections,
            char_count=len(content),
            status="ready",
        )
        logger.info("Document %s processed (%d chars)", document_id, len(content))
    except Exception as e:
        logger.error("Document %s processing failed: %s", document_id, e, exc_info=True)
        update_document(document_id, status="failed", error=str(e))
