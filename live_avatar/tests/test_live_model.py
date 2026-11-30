from avaturn_live_streamer.conversation_engines.gemini_client import live_model_name


def test_the_apps_default_model_becomes_gemini_3_8_live():
    # gemini-2.5-flash-native-audio-latest drops the session (1011) on every call of a tool with
    # arguments while Google Search is on: the apps still ask for it.
    assert live_model_name(None, "models/gemini-2.5-flash-native-audio-latest") == "models/gemini-3.8-live"
    assert live_model_name("", "gemini-2.5-flash-native-audio-latest") == "models/gemini-3.8-live"


def test_no_model_asked_is_the_default():
    assert live_model_name(None, None) == "models/gemini-3.8-live"


def test_the_servers_setting_wins():
    assert live_model_name("gemini-2.5-flash-native-audio-preview-12-2025", "models/gemini-3.8-live") == "models/gemini-2.5-flash-native-audio-preview-12-2025"


def test_a_working_model_the_client_asks_for_is_kept():
    assert live_model_name(None, "models/gemini-2.5-flash-native-audio-preview-12-2025") == "models/gemini-2.5-flash-native-audio-preview-12-2025"


def test_retired_models_are_replaced():
    assert live_model_name(None, "models/gemini-3.1-flash-live-preview") == "models/gemini-3.8-live"
    assert live_model_name(None, "gemini-2.0-flash-exp") == "models/gemini-3.8-live"
