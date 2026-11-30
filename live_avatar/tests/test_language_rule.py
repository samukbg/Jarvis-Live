import types
from pathlib import Path

# gemini_client imports the whole streamer; load just the language rule from its source.
SRC = Path(__file__).resolve().parents[1] / "src/avaturn_live_streamer/conversation_engines/gemini_client.py"
source = SRC.read_text()
start = source.index("_LANGUAGE_NAMES = {")
end = source.index("\n# Gemini Live drops sessions", start)
module = types.ModuleType("language_rule_under_test")
exec(source[start:end], module.__dict__)


def test_language_rule_names_the_language_and_asks_instead_of_guessing():
    rule = module._language_rule("fr-FR")
    assert "The user speaks French" in rule
    assert "ask them to repeat" in rule


def test_language_rule_accepts_short_codes_and_ignores_unknown_ones():
    assert "Portuguese" in module._language_rule("pt")
    assert module._language_rule("pt_BR") == module._language_rule("pt")
    assert module._language_rule(None) == ""
    assert module._language_rule("xx") == ""
