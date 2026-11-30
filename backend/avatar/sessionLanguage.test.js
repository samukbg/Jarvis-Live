import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withSessionLanguage } from './sessionLanguage.js';

test('an avatar session without a language gets the one the apps said the user speaks', () => {
  // Without it Gemini guessed: "Você está me ouvindo?" was heard as Romanian / Italian.
  assert.deepEqual(withSessionLanguage({ model: 'm' }, ['pt', 'en']), { model: 'm', language: 'pt' });
});

test("the app's own language wins", () => {
  assert.deepEqual(withSessionLanguage({ language: 'fr-FR' }, ['pt']), { language: 'fr-FR' });
});

test('nothing known, nothing set', () => {
  assert.deepEqual(withSessionLanguage({ model: 'm' }, []), { model: 'm' });
  assert.deepEqual(withSessionLanguage({ model: 'm' }, undefined), { model: 'm' });
  assert.equal(withSessionLanguage(undefined, ['pt']), undefined);
});
