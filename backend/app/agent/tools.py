"""Agent tools — Spotify player control and Google Search.

Each tool is defined as a plain function with a docstring so the LLM
understands when and how to call it. Tools are registered with the
LangGraph ReAct agent via `create_react_agent(model, tools)`.

Environment variables (set in .env):
    SPOTIPY_CLIENT_ID       – Spotify app client ID
    SPOTIPY_CLIENT_SECRET   – Spotify app client secret
    SPOTIPY_REDIRECT_URI    – OAuth redirect URI (default: http://localhost:8888/callback)
    GOOGLE_SEARCH_API_KEY   – Google Custom Search API key
    GOOGLE_SEARCH_CX        – Google Custom Search engine ID
"""

from __future__ import annotations

import json
import logging
import os
from typing import Optional

import httpx
from langchain_core.tools import tool

logger = logging.getLogger(__name__)


# ── Spotify Tools ─────────────────────────────────────────────────────────────


def _get_spotify_client() -> "spotipy.Spotify":  # type: ignore[name-defined]
    """Create an authenticated Spotify client.

    Uses the Authorization Code flow with cached token.
    Falls back to client credentials if no user token is cached.
    """
    import spotipy
    from spotipy.oauth2 import SpotifyOAuth, SpotifyClientCredentials

    client_id = os.getenv("SPOTIPY_CLIENT_ID")
    client_secret = os.getenv("SPOTIPY_CLIENT_SECRET")
    redirect_uri = os.getenv(
        "SPOTIPY_REDIRECT_URI", "http://localhost:8888/callback"
    )

    if not client_id or not client_secret:
        raise ValueError(
            "Spotify credentials not configured. "
            "Set SPOTIPY_CLIENT_ID and SPOTIPY_CLIENT_SECRET in .env"
        )

    # Try user-authorized flow first (for playback control)
    try:
        auth_manager = SpotifyOAuth(
            client_id=client_id,
            client_secret=client_secret,
            redirect_uri=redirect_uri,
            scope="user-read-playback-state,user-modify-playback-state",
            cache_path=".spotify_cache",
            open_browser=False,
        )
        return spotipy.Spotify(auth_manager=auth_manager)
    except Exception:
        logger.warning("Spotify OAuth failed, falling back to client credentials")

    # Fallback: client credentials (search only, no playback)
    auth_manager = SpotifyClientCredentials(
        client_id=client_id, client_secret=client_secret
    )
    return spotipy.Spotify(auth_manager=auth_manager)


@tool
def spotify_search(query: str, limit: int = 5) -> str:
    """Search Spotify for songs, artists, or albums.

    Use this when the user wants to find music or asks you to play a song.
    Returns track name, artist, album, and Spotify URI.

    Args:
        query: Search query (song name, artist, etc.)
        limit: Maximum number of results (default 5)
    """
    try:
        sp = _get_spotify_client()
        results = sp.search(q=query, type="track", limit=limit)

        tracks = results.get("tracks", {}).get("items", [])
        if not tracks:
            return json.dumps({"results": [], "message": f"No tracks found for '{query}'"})

        formatted = []
        for i, track in enumerate(tracks, 1):
            formatted.append({
                "index": i,
                "name": track["name"],
                "artist": ", ".join(a["name"] for a in track["artists"]),
                "album": track["album"]["name"],
                "uri": track["uri"],
                "duration_ms": track["duration_ms"],
            })

        return json.dumps({"results": formatted})
    except Exception as e:
        logger.error("Spotify search error: %s", e)
        return json.dumps({"error": str(e), "message": "Failed to search Spotify"})


@tool
def spotify_play(track_uri: Optional[str] = None, context_uri: Optional[str] = None) -> str:
    """Play a track or resume playback on the user's active Spotify device.

    Use after spotify_search to play a specific track, or to resume paused playback.

    Args:
        track_uri: Spotify track URI (e.g., "spotify:track:abc123") to play a specific song.
        context_uri: Spotify context URI (album/playlist) to play.
    """
    try:
        sp = _get_spotify_client()
        kwargs: dict = {}

        if track_uri:
            kwargs["uris"] = [track_uri]
        elif context_uri:
            kwargs["context_uri"] = context_uri

        sp.start_playback(**kwargs)
        return json.dumps({"status": "playing", "track_uri": track_uri})
    except Exception as e:
        logger.error("Spotify play error: %s", e)
        return json.dumps({
            "error": str(e),
            "message": "Could not start playback. Make sure Spotify is open and a device is active.",
        })


@tool
def spotify_pause() -> str:
    """Pause the user's current Spotify playback."""
    try:
        sp = _get_spotify_client()
        sp.pause_playback()
        return json.dumps({"status": "paused"})
    except Exception as e:
        logger.error("Spotify pause error: %s", e)
        return json.dumps({"error": str(e), "message": "Could not pause playback"})


@tool
def spotify_currently_playing() -> str:
    """Get information about the currently playing track on Spotify."""
    try:
        sp = _get_spotify_client()
        current = sp.currently_playing()

        if not current or not current.get("item"):
            return json.dumps({"playing": False, "message": "Nothing is currently playing"})

        item = current["item"]
        return json.dumps({
            "playing": current["is_playing"],
            "track": item["name"],
            "artist": ", ".join(a["name"] for a in item["artists"]),
            "album": item["album"]["name"],
            "progress_ms": current.get("progress_ms", 0),
            "duration_ms": item["duration_ms"],
        })
    except Exception as e:
        logger.error("Spotify currently_playing error: %s", e)
        return json.dumps({"error": str(e), "message": "Could not get current playback info"})


@tool
def spotify_skip() -> str:
    """Skip to the next track in the user's Spotify queue."""
    try:
        sp = _get_spotify_client()
        sp.next_track()
        return json.dumps({"status": "skipped"})
    except Exception as e:
        logger.error("Spotify skip error: %s", e)
        return json.dumps({"error": str(e), "message": "Could not skip track"})


# ── Google Search Tool ────────────────────────────────────────────────────────


@tool
def google_search(query: str, num_results: int = 5) -> str:
    """Search the web using Google Custom Search.

    Use this when the user asks about current events, facts, or anything
    that requires looking up information online.

    Args:
        query: Search query string.
        num_results: Number of results to return (max 10, default 5).
    """
    api_key = os.getenv("GOOGLE_SEARCH_API_KEY")
    cx = os.getenv("GOOGLE_SEARCH_CX")

    if not api_key or not cx:
        return json.dumps({
            "error": "Google Search not configured",
            "message": "Set GOOGLE_SEARCH_API_KEY and GOOGLE_SEARCH_CX in .env",
        })

    try:
        url = "https://www.googleapis.com/customsearch/v1"
        params = {
            "key": api_key,
            "cx": cx,
            "q": query,
            "num": min(num_results, 10),
        }

        with httpx.Client(timeout=10.0) as client:
            resp = client.get(url, params=params)
            resp.raise_for_status()
            data = resp.json()

        items = data.get("items", [])
        if not items:
            return json.dumps({"results": [], "message": f"No results found for '{query}'"})

        formatted = []
        for i, item in enumerate(items, 1):
            formatted.append({
                "index": i,
                "title": item.get("title", ""),
                "snippet": item.get("snippet", ""),
                "link": item.get("link", ""),
            })

        return json.dumps({"results": formatted})
    except Exception as e:
        logger.error("Google Search error: %s", e)
        return json.dumps({"error": str(e), "message": "Search failed"})


# ── Tool Registry ─────────────────────────────────────────────────────────────

ALL_TOOLS = [
    spotify_search,
    spotify_play,
    spotify_pause,
    spotify_currently_playing,
    spotify_skip,
    google_search,
]
