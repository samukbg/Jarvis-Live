// The live avatar's Gemini session gets the user's language (the streamer turns it into a
// language rule): without one, Gemini guesses from the audio and a short or noisy Portuguese
// sentence is heard as Romanian or Italian, then answered or acted on as something else.

/** The engine config with `language` set from the languages the apps said (["pt", "en"]), unless it has one. */
export function withSessionLanguage(engine, languages) {
  if (!engine || engine.language) return engine;
  const language = Array.isArray(languages) ? languages.find((l) => typeof l === 'string' && l.trim()) : undefined;
  return language ? { ...engine, language } : engine;
}
