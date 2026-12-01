import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import { flushCaches, resolveLogFile, unloadOllamaModels } from './quickActions.js';

test('the installed app serves its server log from <home>/logs', () => {
  const home = '/Users/a/.jarvis';
  const have = new Set([path.join(home, 'logs', 'jarvis-server.log')]);
  const r = resolveLogFile('backend.log', { home, root: '/opt/jarvis', exists: (f) => have.has(f) });
  assert.equal(r.file, path.join(home, 'logs', 'jarvis-server.log'));
  assert.equal(r.name, 'jarvis-server.log');
});

test('a checkout serves <repo>/backend.log; unknown names fall back to it', () => {
  const have = new Set([path.join('/repo', 'backend.log')]);
  const r = resolveLogFile('../../.env', { root: '/repo', exists: (f) => have.has(f) });
  assert.equal(r.file, path.join('/repo', 'backend.log'));
  assert.equal(r.name, 'backend.log');
});

test('a missing log says which one', () => {
  assert.deepEqual(resolveLogFile('live_avatar.log', { root: '/repo', exists: () => false }), { file: null, name: 'live_avatar.log' });
});

test('unloads every model each Ollama server holds, skipping servers that are down', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push([url, opts?.body]);
    if (url.startsWith('http://down')) throw new Error('ECONNREFUSED');
    if (url.endsWith('/api/ps')) return { ok: true, json: async () => ({ models: [{ name: 'qwen3.5:9b' }, { model: 'gemma4:31b' }] }) };
    return { ok: true, json: async () => ({}) };
  };
  const names = await unloadOllamaModels(['http://a:11434/', 'http://down:11434'], { fetchImpl });
  assert.deepEqual(names.sort(), ['gemma4:31b', 'qwen3.5:9b']);
  const unloads = calls.filter(([u]) => u.endsWith('/api/generate')).map(([, b]) => JSON.parse(b));
  assert.deepEqual(unloads.map((b) => b.keep_alive), [0, 0]);
});

test('flush reports what it cleared, what failed and the models it unloaded', async () => {
  let refreshed = 0;
  const r = await flushCaches({
    steps: { 'card lookups': () => {}, 'news feed': () => { throw new Error('x'); } },
    ollamaServers: ['http://a'],
    unload: async () => ['qwen3.5:9b'],
    refresh: [async () => { refreshed += 1; }],
  });
  assert.deepEqual(r.cleared, ['card lookups']);
  assert.deepEqual(r.failed, ['news feed']);
  assert.equal(refreshed, 1);
  assert.equal(r.msg, "Cleared card lookups; unloaded qwen3.5:9b from memory; couldn't clear news feed.");
});
