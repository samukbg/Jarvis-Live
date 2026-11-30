import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutEchoedInput } from './streamerErrors.js';

test('a 422 from the streamer loses the echoed request (and the Gemini key in it)', () => {
  const reply = { detail: [{ type: 'missing', loc: ['body', 'background_id'], msg: 'Field required', input: { engine: { api_key: 'AIza-secret' } }, ctx: {} }] };
  const out = withoutEchoedInput(reply);
  assert.deepEqual(out, { detail: [{ type: 'missing', loc: ['body', 'background_id'], msg: 'Field required' }] });
  assert.ok(!JSON.stringify(out).includes('AIza-secret'));
});

test('other replies pass unchanged', () => {
  assert.deepEqual(withoutEchoedInput({ sdp: 'v=0', type: 'answer' }), { sdp: 'v=0', type: 'answer' });
  assert.deepEqual(withoutEchoedInput({ detail: 'Session busy' }), { detail: 'Session busy' });
  assert.equal(withoutEchoedInput(null), null);
});
