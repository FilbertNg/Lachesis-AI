"""Tests for the sentence parser."""

from app.llm.parser import parse_sentence, parse_stream


class TestParseSentence:
    """Tests for parse_sentence (single line)."""

    def test_valid_single_line(self) -> None:
        result = parse_sentence("EMO:happy|JP:今日はいい天気ですね！|EN:The weather is nice today!")
        assert result is not None
        assert result.emotion == "happy"
        assert result.japanese == "今日はいい天気ですね！"
        assert result.english == "The weather is nice today!"

    def test_valid_thinking_emotion(self) -> None:
        result = parse_sentence("EMO:thinking|JP:どうしようかな…|EN:What should I do...")
        assert result is not None
        assert result.emotion == "thinking"

    def test_valid_all_emotions(self) -> None:
        """Every supported emotion should parse correctly."""
        for emotion in ["happy", "sad", "thinking", "angry", "surprise", "shy", "neutral"]:
            result = parse_sentence(f"EMO:{emotion}|JP:テスト|EN:Test")
            assert result is not None
            assert result.emotion == emotion

    def test_valid_with_colon_in_text(self) -> None:
        """Colons inside JP/EN values should not break parsing."""
        result = parse_sentence("EMO:surprise|JP:えっ：本当？|EN:Wait: really?")
        assert result is not None
        assert result.japanese == "えっ：本当？"
        assert result.english == "Wait: really?"

    def test_malformed_no_emo_prefix(self) -> None:
        result = parse_sentence("happy|JP:テスト|EN:Test")
        assert result is None

    def test_malformed_missing_jp(self) -> None:
        result = parse_sentence("EMO:happy|EN:Hello!")
        assert result is None

    def test_malformed_missing_en(self) -> None:
        result = parse_sentence("EMO:happy|JP:こんにちは")
        assert result is None

    def test_malformed_missing_emo(self) -> None:
        result = parse_sentence("JP:テスト|EN:Test")
        assert result is None

    def test_empty_string(self) -> None:
        result = parse_sentence("")
        assert result is None

    def test_whitespace_only(self) -> None:
        result = parse_sentence("   ")
        assert result is None

    def test_whitespace_around_values(self) -> None:
        result = parse_sentence("  EMO: happy |JP: テスト |EN: Test  ")
        assert result is not None
        assert result.emotion == "happy"
        assert result.japanese == "テスト"
        assert result.english == "Test"

    def test_pipe_in_text_limitation(self) -> None:
        """Pipe characters in EN/JP text are treated as segment delimiters.

        The simple split-based parser treats ALL pipes as delimiters, so
        values containing pipes get truncated. This is acceptable because
        Japanese/English dialogue text rarely uses the '|' character.
        """
        # Pipe in EN value: "EN:a | b" splits into segments "EN:a " and " b"
        # The " b" segment has no colon so it's ignored, but EMO/JP/EN are all present
        result = parse_sentence("EMO:happy|JP:テスト|EN:a | b")
        assert result is not None
        assert result.emotion == "happy"
        assert result.japanese == "テスト"
        assert result.english == "a"  # Truncated at the pipe — known limitation


class TestParseStream:
    """Tests for parse_stream (multi-line chunk)."""

    def test_multiple_lines(self) -> None:
        chunk = (
            "EMO:happy|JP:こんにちは！|EN:Hello!\n"
            "EMO:thinking|JP:元気かな？|EN:I wonder how you are?"
        )
        results = parse_stream(chunk)
        assert len(results) == 2
        assert results[0].emotion == "happy"
        assert results[1].emotion == "thinking"

    def test_mixed_valid_and_invalid(self) -> None:
        chunk = (
            "EMO:happy|JP:テスト|EN:Test\n"
            "this is not valid\n"
            "EMO:sad|JP:寂しい|EN:Lonely"
        )
        results = parse_stream(chunk)
        assert len(results) == 2
        assert results[0].emotion == "happy"
        assert results[1].emotion == "sad"

    def test_single_line(self) -> None:
        results = parse_stream("EMO:happy|JP:テスト|EN:Test")
        assert len(results) == 1

    def test_empty_chunk(self) -> None:
        results = parse_stream("")
        assert len(results) == 0

    def test_all_invalid(self) -> None:
        results = parse_stream("not valid\nalso not valid")
        assert len(results) == 0

    def test_trailing_newline(self) -> None:
        results = parse_stream("EMO:happy|JP:テスト|EN:Test\n")
        assert len(results) == 1
