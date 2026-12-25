import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceOwner } from './voiceOwner.js';

const setup = () => {
  let t = 1_000_000;
  const clients = new Set();
  const voice = createVoiceOwner({ clients, now: () => t });
  const device = (kind) => { const c = { readyState: 1, jarvisDevice: kind }; clients.add(c); voice.pong(c); return c; };
  return { voice, clients, device, wait: (ms) => { t += ms; } };
};

test('Jarvis is heard on the device whose mic was turned on last, else on all of them', () => {
  const { voice, device } = setup();
  const phone = device('iphone'), mac = device(null);
  assert.deepEqual(voice.targets(), [phone, mac]);
  voice.take(phone);
  assert.deepEqual(voice.targets(), [phone]);
  voice.take(mac);
  assert.deepEqual(voice.targets(), [mac]);
  voice.release(phone); // not the owner: nothing changes
  assert.deepEqual(voice.targets(), [mac]);
  voice.release(mac);
  assert.equal(voice.get(), null);
});

test('a phone that reconnects with its mic on is heard on the new connection (2026-12-24: text, no sound)', () => {
  const { voice, device, wait } = setup();
  const before = device('iphone');
  voice.take(before);
  voice.heard(before);
  // The network dropped: the old connection still looks open, and the app doesn't send mic_toggle again.
  wait(4000);
  const after = device('iphone');
  assert.equal(voice.heard(after), true);
  assert.deepEqual(voice.targets(), [after]);
  assert.equal(voice.heard(after), false); // it already is the one
});

test('another device with its mic on does not take the voice from the one talking', () => {
  const { voice, device, wait } = setup();
  const mac = device(null), phone = device('iphone');
  voice.take(phone);
  voice.heard(phone);
  wait(5000); // the phone holds its mic back while Jarvis talks
  assert.equal(voice.heard(mac), false);
  assert.deepEqual(voice.targets(), [phone]);
  // Nor does a second phone, while the first is being spoken to.
  const other = device('iphone');
  voice.heard(phone);
  wait(500);
  assert.equal(voice.heard(other), false);
  assert.deepEqual(voice.targets(), [phone]);
});

test('a device that stopped answering pings no longer keeps the voice', () => {
  const { voice, device, wait } = setup();
  const mac = device(null), phone = device('iphone');
  voice.take(mac);
  wait(20_000);
  voice.seen(phone);
  assert.deepEqual(voice.targets(), [mac]); // one late answer is nothing
  wait(20_000);
  voice.seen(phone);
  assert.ok(voice.targets().includes(phone)); // typed on the phone: heard there
  assert.equal(voice.heard(phone), true);
  assert.deepEqual(voice.targets(), [phone]);
});

test('a watch (no pings over HTTP) keeps the voice; a closed connection does not', () => {
  const { voice, clients, device, wait } = setup();
  const phone = device('iphone');
  const watch = { readyState: 1 };
  voice.seen(watch); // what it sends isn't an answer to a ping
  clients.add(watch);
  voice.take(watch);
  wait(300_000);
  assert.deepEqual(voice.targets(), [watch]);
  watch.readyState = 3;
  assert.ok(voice.targets().includes(phone));
});
