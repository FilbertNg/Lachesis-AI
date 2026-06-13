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
