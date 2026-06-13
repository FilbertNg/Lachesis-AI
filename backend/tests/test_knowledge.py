"""Tests for the document knowledge system."""

from __future__ import annotations

import pytest

from app.memory.database import get_db


class TestKnowledgeSchema:
    def test_documents_table(self, tmp_db):
        db = get_db()
        cols = {r["name"] for r in db.query_all("PRAGMA table_info(documents)")}
        for c in ("id", "user_id", "filename", "doc_type", "category", "content",
                  "summary", "section_map", "status", "file_path"):
            assert c in cols

    def test_conversation_documents_table(self, tmp_db):
        db = get_db()
        cols = {r["name"] for r in db.query_all("PRAGMA table_info(conversation_documents)")}
        for c in ("conversation_id", "document_id", "retrieval_mode", "enabled"):
            assert c in cols


class TestExtract:
    def test_txt_extraction(self, tmp_path):
        from app.knowledge.extract import extract_text
        f = tmp_path / "notes.txt"
        f.write_text("Hello world.\n\nSecond paragraph.", encoding="utf-8")
        text, sections = extract_text(str(f), "txt")
        assert "Hello world" in text
        assert isinstance(sections, list)

    def test_md_extraction_splits_headings(self, tmp_path):
        from app.knowledge.extract import extract_text
        f = tmp_path / "doc.md"
        f.write_text("# Intro\nbody one\n## Details\nbody two", encoding="utf-8")
        text, sections = extract_text(str(f), "md")
        headings = [s["heading"] for s in sections]
        assert "Intro" in headings and "Details" in headings

    def test_unknown_type_raises(self, tmp_path):
        from app.knowledge.extract import extract_text
        with pytest.raises(ValueError):
            extract_text("x.xyz", "xyz")

    def test_dispatch_uses_pymupdf_for_pdf(self, monkeypatch):
        """PDF path delegates to pymupdf4llm (mocked so no real PDF needed).

        Also verifies page-number propagation: pymupdf4llm emits the page
        number under "page" or "page_number" (version-dependent), and the
        extractor must surface it into the section_map.
        """
        from app.knowledge import extract as extract_mod
        def fake_to_markdown(path, page_chunks=True):
            return [
                {"metadata": {"page": 3, "title": "T"}, "text": "pdf body page one"},
                {"metadata": {"page_number": 5, "title": "T2"}, "text": "pdf body page two"},
            ]
        monkeypatch.setattr(extract_mod.pymupdf4llm, "to_markdown", fake_to_markdown)
        text, sections = extract_mod.extract_text("fake.pdf", "pdf")
        assert "pdf body page one" in text and "pdf body page two" in text
        assert [s["page"] for s in sections] == [3, 5]   # both key variants propagate

    def test_fallback_to_plain_on_docx_failure(self, tmp_path):
        """A corrupt .docx triggers the plain-text fallback (not a crash)."""
        from app.knowledge.extract import extract_text
        f = tmp_path / "bad.docx"
        f.write_bytes(b"this is not really a docx file, just plain bytes")
        text, sections = extract_text(str(f), "docx")
        assert "plain bytes" in text    # fallback read it as raw text
        assert sections == []           # plain non-md path yields no sections


class TestSummarize:
    @pytest.mark.asyncio
    async def test_summarize_parses_json(self, monkeypatch):
        from app.knowledge import summarize as summ

        class FakeResp:
            content = '{"summary": "A short summary.", "sections": [{"heading": "Intro", "snippet": "s"}]}'

        async def fake_ainvoke(messages):
            return FakeResp()

        monkeypatch.setattr(summ, "_get_llm", lambda: type("L", (), {"ainvoke": staticmethod(fake_ainvoke)})())
        summary, sections = await summ.summarize_content("long content", "My Doc")
        assert summary == "A short summary."
        assert sections[0]["heading"] == "Intro"

    @pytest.mark.asyncio
    async def test_summarize_truncates_input(self, monkeypatch):
        from app.knowledge import summarize as summ
        captured = {}
        class FakeResp:
            content = '{"summary": "ok", "sections": []}'
        async def fake_ainvoke(messages):
            captured["prompt"] = messages[0]["content"]
            return FakeResp()
        monkeypatch.setattr(summ, "_get_llm", lambda: type("L", (), {"ainvoke": staticmethod(fake_ainvoke)})())
        huge = "x " * 20000
        await summ.summarize_content(huge, "Big")
        assert len(captured["prompt"]) < len(huge)   # was truncated before sending


class TestKnowledgeStore:
    def test_create_and_get_document(self, tmp_db):
        from app.knowledge.store import create_document, get_document
        did = create_document(filename="a.pdf", title="A", doc_type="pdf", category="teaching", file_path="/tmp/a.pdf")
        doc = get_document(did)
        assert doc["title"] == "A"
        assert doc["status"] == "processing"

    def test_update_document_after_processing(self, tmp_db):
        from app.knowledge.store import create_document, update_document, get_document
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a.txt")
        update_document(did, content="c", summary="s", section_map=[{"heading": "H"}], char_count=2, status="ready")
        doc = get_document(did)
        assert doc["status"] == "ready"
        assert doc["summary"] == "s"
        assert doc["section_map"] == [{"heading": "H"}]

    def test_update_document_persists_file_path(self, tmp_db):
        # Regression: the upload flow writes the file to disk, THEN records its
        # path via update_document. If file_path isn't whitelisted, extraction
        # later reads "" -> Path("") == Path(".") -> PermissionError.
        from app.knowledge.store import create_document, update_document, get_document
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        update_document(did, file_path="/uploads/1_a.txt")
        doc = get_document(did)
        assert doc["file_path"] == "/uploads/1_a.txt"

    def test_list_documents(self, tmp_db):
        from app.knowledge.store import create_document, list_documents
        create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        create_document(filename="b.txt", title="B", doc_type="txt", file_path="/tmp/b")
        assert len(list_documents()) == 2

    def test_delete_document_cascades_activation(self, tmp_db):
        from app.knowledge.store import (
            create_document, delete_document, set_active_documents, get_active_documents,
        )
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "summary"}])
        delete_document(did)
        assert get_active_documents("convA") == []   # cascade removed the activation

    def test_default_mode_by_category(self, tmp_db):
        from app.knowledge.store import create_document, default_retrieval_mode
        did_world = create_document(filename="w.txt", title="W", doc_type="txt", category="worldbuilding", file_path="/tmp/w")
        did_teach = create_document(filename="t.txt", title="T", doc_type="txt", category="teaching", file_path="/tmp/t")
        assert default_retrieval_mode(did_world) == "summary"
        assert default_retrieval_mode(did_teach) in ("full", "rag")  # Phase 3 picks; Phase 2 uses summary

    def test_set_and_get_active_documents(self, tmp_db):
        from app.knowledge.store import create_document, set_active_documents, get_active_documents
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "summary", "enabled": True}])
        active = get_active_documents("convA")
        assert active[0]["document_id"] == did
        assert active[0]["retrieval_mode"] == "summary"


class TestPipeline:
    @pytest.mark.asyncio
    async def test_process_document_happy_path(self, tmp_db, tmp_path, monkeypatch):
        from app.knowledge import pipeline as pl
        from app.knowledge.store import create_document, get_document

        f = tmp_path / "n.txt"
        f.write_text("Some content to summarize that is long enough to clear the pipeline minimum length check.", encoding="utf-8")
        did = create_document(filename="n.txt", title="N", doc_type="txt", file_path=str(f))

        async def fake_summ(content, title):
            return "SUM", [{"heading": "H", "snippet": "s"}]
        monkeypatch.setattr(pl, "summarize_content", fake_summ)
        monkeypatch.setattr(pl, "embed_texts", lambda texts: [[0.1] * 8 for _ in texts])

        await pl.process_document(did)
        doc = get_document(did)
        assert doc["status"] == "ready"
        assert doc["summary"] == "SUM"
        assert doc["char_count"] > 0

    @pytest.mark.asyncio
    async def test_process_document_marks_failed(self, tmp_db, monkeypatch):
        from app.knowledge import pipeline as pl
        from app.knowledge.store import create_document, get_document

        did = create_document(filename="x.txt", title="X", doc_type="txt", file_path="/nonexistent/x.txt")
        await pl.process_document(did)
        doc = get_document(did)
        assert doc["status"] == "failed"
        assert doc["error"]  # non-empty


class FakeUploadFile:
    def __init__(self, filename: str, data: bytes):
        self.filename = filename
        self._data = data
    async def read(self):
        return self._data


class TestDocumentEndpoints:
    @pytest.mark.asyncio
    async def test_upload_creates_processing_doc(self, tmp_db, tmp_path, monkeypatch):
        from app.main import upload_document, list_documents_endpoint
        # Avoid real background processing in this test
        async def noop(doc_id):
            pass
        monkeypatch.setattr("app.main.process_document", noop, raising=False)
        # If process_document is imported under a different path, patch app.knowledge.pipeline too
        import app.knowledge.pipeline as pl
        monkeypatch.setattr(pl, "process_document", noop)

        f = FakeUploadFile("notes.txt", b"hello world")
        res = await upload_document(f)
        assert res["status"] == "uploaded"
        listing = await list_documents_endpoint()
        assert any(d["filename"] == "notes.txt" for d in listing["documents"])

    @pytest.mark.asyncio
    async def test_upload_rejects_bad_type(self, tmp_db):
        from app.main import upload_document
        from fastapi.responses import JSONResponse
        res = await upload_document(FakeUploadFile("x.xyz", b"data"))
        assert isinstance(res, JSONResponse) and res.status_code == 400

    @pytest.mark.asyncio
    async def test_delete_endpoint(self, tmp_db):
        from app.knowledge.store import create_document
        from app.main import delete_document_endpoint, list_documents_endpoint
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        await delete_document_endpoint(did)
        listing = await list_documents_endpoint()
        assert listing["documents"] == []


class TestSummaryBlock:
    def test_builds_block_from_active_summaries(self, tmp_db):
        from app.knowledge.store import create_document, update_document, set_active_documents
        from app.knowledge.prompt import build_summary_block
        did = create_document(filename="a.txt", title="Algorithms", doc_type="txt", category="teaching", file_path="/tmp/a")
        update_document(did, summary="Greedy algorithms pick locally optimal steps.", status="ready")
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "summary"}])
        block = build_summary_block("convA")
        assert "Algorithms" in block
        assert "Greedy algorithms" in block

    def test_empty_when_nothing_ready(self, tmp_db):
        from app.knowledge.prompt import build_summary_block
        assert build_summary_block("convA") == ""


class TestPhase3Schema:
    def test_document_chunks_table(self, tmp_db):
        from app.memory.database import get_db
        cols = {r["name"] for r in get_db().query_all("PRAGMA table_info(document_chunks)")}
        for c in ("id", "document_id", "chunk_index", "text", "embedding"):
            assert c in cols

    def test_conversation_settings_table(self, tmp_db):
        from app.memory.database import get_db
        cols = {r["name"] for r in get_db().query_all("PRAGMA table_info(conversation_settings)")}
        for c in ("conversation_id", "setting_key", "setting_value"):
            assert c in cols


class TestEmbeddings:
    def test_embed_text_returns_float_vector(self, monkeypatch):
        from app.knowledge import embeddings as emb
        monkeypatch.setattr(emb, "_embed_via_gemini", lambda texts: [[0.1, 0.2, 0.3]] * len(texts))
        vec = emb.embed_text("hello")
        assert isinstance(vec, list) and all(isinstance(x, float) for x in vec)

    def test_embed_batch_returns_one_per_input(self, monkeypatch):
        from app.knowledge import embeddings as emb
        monkeypatch.setattr(emb, "_embed_via_gemini", lambda texts: [[0.0] * 4 for _ in texts])
        out = emb.embed_texts(["a", "b", "c"])
        assert len(out) == 3

    def test_cosine_similarity(self):
        from app.knowledge.embeddings import cosine_similarity
        assert cosine_similarity([1, 0, 0], [1, 0, 0]) > 0.999
        assert cosine_similarity([1, 0, 0], [0, 1, 0]) < 0.01


class TestChunker:
    def test_chunks_respect_target_size(self):
        from app.knowledge.chunk import chunk_text
        text = ("Sentence one. " * 200)   # ~1800 words
        chunks = chunk_text(text, target_words=100, overlap_words=20)
        assert len(chunks) > 1
        assert all(len(c.split()) <= 140 for c in chunks)   # target + overlap slack

    def test_short_text_one_chunk(self):
        from app.knowledge.chunk import chunk_text
        assert chunk_text("short text", target_words=100) == ["short text"]

    def test_empty_returns_empty(self):
        from app.knowledge.chunk import chunk_text
        assert chunk_text("") == []


class TestChunkStore:
    def test_store_and_get_chunks(self, tmp_db):
        from app.knowledge.store import create_document, store_chunks, get_chunks
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        store_chunks(did, ["one", "two"], [[0.1, 0.2], [0.3, 0.4]])
        chunks = get_chunks([did])
        assert len(chunks) == 2
        assert chunks[0]["embedding"] == [0.1, 0.2]


class TestRetriever:
    def test_retrieve_ranks_relevant_chunk_first(self, tmp_db, monkeypatch):
        from app.knowledge import retriever as rt
        from app.knowledge.store import create_document, store_chunks, set_active_documents

        did = create_document(filename="a.txt", title="Algorithms", doc_type="txt", category="teaching", file_path="/tmp/a")
        # query embedding ~ chunk0 embedding (high sim); chunk1 orthogonal
        store_chunks(did, ["greedy picks local optimum", "cooking ramen recipe"],
                     [[1.0, 0.0], [0.0, 1.0]])
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "rag"}])

        # stub embed_texts: query "greedy" embeds near [1,0]
        monkeypatch.setattr(rt, "embed_texts", lambda texts: [[0.99, 0.01]] * len(texts))
        hits = rt.retrieve("convA", "explain greedy")
        assert hits and "greedy" in hits[0]["text"]

    def test_below_threshold_returns_empty(self, tmp_db, monkeypatch):
        from app.knowledge import retriever as rt
        from app.knowledge.store import create_document, store_chunks, set_active_documents
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        store_chunks(did, ["unrelated"], [[1.0, 0.0]])
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "rag"}])
        monkeypatch.setattr(rt, "embed_texts", lambda texts: [[0.0, 1.0]])   # orthogonal
        assert rt.retrieve("convA", "hello", threshold=0.9) == []


class TestBudget:
    def test_all_full_fit(self, tmp_db):
        from app.knowledge import budget as bg
        from app.knowledge.store import create_document, update_document
        d1 = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        update_document(d1, content="x" * 100, status="ready")
        ids = bg.filter_full_within_budget([d1], budget_tokens=10_000)
        assert ids == [d1]

    def test_exceeds_budget_drops_last(self, tmp_db):
        from app.knowledge import budget as bg
        from app.knowledge.store import create_document, update_document
        big = create_document(filename="big.txt", title="Big", doc_type="txt", file_path="/tmp/big")
        update_document(big, content="y" * 100_000, status="ready")   # ~25k tokens
        small = create_document(filename="s.txt", title="S", doc_type="txt", file_path="/tmp/s")
        update_document(small, content="z" * 100, status="ready")
        ids = bg.filter_full_within_budget([big, small], budget_tokens=10_000)
        assert big not in ids   # too big alone
        assert small in ids


class TestFullBlock:
    def test_full_block_stuffs_content(self, tmp_db):
        from app.knowledge import prompt as kp
        from app.knowledge.store import create_document, update_document, set_active_documents
        did = create_document(filename="a.txt", title="Notes", doc_type="txt", category="teaching", file_path="/tmp/a")
        update_document(did, content="Greedy algorithms choose the local optimum at each step.", summary="s", status="ready")
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "full"}])
        block = kp.build_knowledge_stable_block("convA")
        assert "local optimum" in block     # full content present
