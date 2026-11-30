import asyncio

from pydantic import TypeAdapter

from avaturn_live_streamer.conversation_engines.builders import EngineOptions, build_engine


def test_the_users_language_reaches_the_gemini_session():
    # The apps send it in the offer's engine; it was dropped here, so Gemini guessed the language
    # (Portuguese heard as Romanian / Italian) on every session.
    options = TypeAdapter(EngineOptions).validate_python(
        {"type": "gemini", "api_key": "SERVER_MANAGED", "avatar_id": "maria", "language": "pt"}
    )
    cfg, _run = asyncio.run(build_engine(options, stream_id="test"))
    assert cfg.language == "pt"


def test_no_language_is_none():
    options = TypeAdapter(EngineOptions).validate_python({"type": "gemini", "api_key": "SERVER_MANAGED"})
    cfg, _run = asyncio.run(build_engine(options, stream_id="test"))
    assert cfg.language is None
