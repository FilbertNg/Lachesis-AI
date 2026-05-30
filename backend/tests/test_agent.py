"""Tests for agent tools and graph."""

from __future__ import annotations

import json
import os
from unittest.mock import MagicMock, patch

import pytest


class TestSpotifyTools:
    """Tests for Spotify tool definitions."""

    def test_spotify_search_tool_defined(self):
        """spotify_search should be a valid LangChain tool."""
        from app.agent.tools import spotify_search

        assert spotify_search.name == "spotify_search"
        assert "query" in spotify_search.description.lower() or "search" in spotify_search.description.lower()

    def test_spotify_play_tool_defined(self):
        """spotify_play should be a valid LangChain tool."""
        from app.agent.tools import spotify_play

        assert spotify_play.name == "spotify_play"

    def test_spotify_pause_tool_defined(self):
        """spotify_pause should be a valid LangChain tool."""
        from app.agent.tools import spotify_pause

        assert spotify_pause.name == "spotify_pause"

    def test_spotify_currently_playing_tool_defined(self):
        """spotify_currently_playing should be a valid LangChain tool."""
        from app.agent.tools import spotify_currently_playing

        assert spotify_currently_playing.name == "spotify_currently_playing"

    def test_spotify_skip_tool_defined(self):
        """spotify_skip should be a valid LangChain tool."""
        from app.agent.tools import spotify_skip

        assert spotify_skip.name == "spotify_skip"

    @patch("app.agent.tools._get_spotify_client")
    def test_spotify_search_no_results(self, mock_get_client):
        """spotify_search returns empty results when nothing found."""
        from app.agent.tools import spotify_search

        mock_sp = MagicMock()
        mock_sp.search.return_value = {"tracks": {"items": []}}
        mock_get_client.return_value = mock_sp

        result = json.loads(spotify_search.invoke({"query": "nonexistent song xyz"}))
        assert result["results"] == []

    @patch("app.agent.tools._get_spotify_client")
    def test_spotify_search_with_results(self, mock_get_client):
        """spotify_search returns formatted track results."""
        from app.agent.tools import spotify_search

        mock_sp = MagicMock()
        mock_sp.search.return_value = {
            "tracks": {
                "items": [
                    {
                        "name": "Test Song",
                        "artists": [{"name": "Test Artist"}],
                        "album": {"name": "Test Album"},
                        "uri": "spotify:track:abc123",
                        "duration_ms": 180000,
                    }
                ]
            }
        }
        mock_get_client.return_value = mock_sp

        result = json.loads(spotify_search.invoke({"query": "test song"}))
        assert len(result["results"]) == 1
        assert result["results"][0]["name"] == "Test Song"
        assert result["results"][0]["uri"] == "spotify:track:abc123"

    @patch("app.agent.tools._get_spotify_client")
    def test_spotify_currently_playing_nothing(self, mock_get_client):
        """spotify_currently_playing returns nothing playing."""
        from app.agent.tools import spotify_currently_playing

        mock_sp = MagicMock()
        mock_sp.currently_playing.return_value = None
        mock_get_client.return_value = mock_sp

        result = json.loads(spotify_currently_playing.invoke({}))
        assert result["playing"] is False


class TestGoogleSearchTool:
    """Tests for Google Search tool."""

    def test_google_search_tool_defined(self):
        """google_search should be a valid LangChain tool."""
        from app.agent.tools import google_search

        assert google_search.name == "google_search"
        assert "search" in google_search.description.lower()

    def test_google_search_not_configured(self):
        """google_search returns error when API keys not set."""
        from app.agent.tools import google_search

        # Ensure keys are not set
        with patch.dict(os.environ, {}, clear=True):
            # Need to remove the keys if they exist
            env = os.environ.copy()
            env.pop("GOOGLE_SEARCH_API_KEY", None)
            env.pop("GOOGLE_SEARCH_CX", None)
            with patch.dict(os.environ, env, clear=True):
                result = json.loads(google_search.invoke({"query": "test"}))
                assert "error" in result


class TestToolRegistry:
    """Tests for the tool registry."""

    def test_all_tools_registered(self):
        """ALL_TOOLS should contain all defined tools."""
        from app.agent.tools import ALL_TOOLS

        assert len(ALL_TOOLS) == 6
        tool_names = {t.name for t in ALL_TOOLS}
        assert "spotify_search" in tool_names
        assert "spotify_play" in tool_names
        assert "spotify_pause" in tool_names
        assert "spotify_currently_playing" in tool_names
        assert "spotify_skip" in tool_names
        assert "google_search" in tool_names


class TestAgentGraph:
    """Tests for the LangGraph agent."""

    def test_agent_import(self):
        """Agent module should import without errors."""
        from app.agent.graph import get_agent, stream_agent_response

        assert callable(get_agent)
        assert callable(stream_agent_response)

    def test_agent_creation(self):
        """get_agent should return a compiled graph."""
        from app.agent.graph import get_agent

        agent = get_agent()
        assert agent is not None
        # Compiled graph should have an invoke method
        assert hasattr(agent, "invoke") or hasattr(agent, "astream")
