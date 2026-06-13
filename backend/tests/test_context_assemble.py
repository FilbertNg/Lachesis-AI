"""Tests for the system-prompt assembler (stable/dynamic ordering)."""

from __future__ import annotations


class TestAssembleSystemPrompt:
    def test_basic_order(self):
        from app.context.assemble import assemble_system_prompt
        out = assemble_system_prompt(
            character_prompt="CHAR",
            user_info_block="UI",
            memory_block="MEM",
        )
        # stable prefix first, dynamic after
        assert out.index("CHAR") < out.index("UI") < out.index("MEM")

    def test_stable_prefix_identical_when_only_dynamic_changes(self):
        """Cacheability: changing the dynamic suffix must not alter the stable prefix bytes."""
        from app.context.assemble import assemble_system_prompt
        a = assemble_system_prompt(character_prompt="CHAR", user_info_block="UI", memory_block="MEM_A")
        b = assemble_system_prompt(character_prompt="CHAR", user_info_block="UI", memory_block="MEM_B")
        stable = "CHAR" + "UI"
        assert a.startswith(stable)
        assert b.startswith(stable)   # same cached prefix
        assert a != b                  # only dynamic differs

    def test_empty_sections_ok(self):
        from app.context.assemble import assemble_system_prompt
        assert assemble_system_prompt(character_prompt="CHAR") == "CHAR"

    def test_stable_extra_before_memory(self):
        """Phase 2/3: stable_extra (doc text) sits in the stable prefix, before memory."""
        from app.context.assemble import assemble_system_prompt
        out = assemble_system_prompt(
            character_prompt="CHAR",
            user_info_block="UI",
            stable_extra="DOCS",
            memory_block="MEM",
            dynamic_extra="RAG",
        )
        assert out.index("DOCS") < out.index("MEM")
        assert out.index("MEM") < out.index("RAG")
