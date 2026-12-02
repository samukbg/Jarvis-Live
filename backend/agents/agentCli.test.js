import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { agentCommand, runAgentCli } from './agentCli.js';

test('each agent’s command line: the prompt on stdin (or one safe argument), the model chosen', () => {
  assert.deepEqual(agentCommand('claude', { prompt: 'P', model: 'haiku' }), { cmd: 'claude', args: ['--dangerously-skip-permissions', '-p', '--output-format', 'text', '--model', 'haiku'], stdin: 'P' });
  assert.deepEqual(agentCommand('claude', { prompt: 'P', model: 'bad name; rm -rf' }).args.at(-1), 'sonnet', 'an unsafe model name is never passed');
  assert.deepEqual(agentCommand('gemini', { prompt: 'P', model: 'gemini-3.8-flash-high', agyModels: ['gemini-3.8-flash-high', 'gemini-3.8-flash-low'], effort: 'low' }),
    { cmd: 'agy', args: ['--dangerously-skip-permissions', '--model', 'gemini-3.8-flash-low'], stdin: 'P' });
  assert.deepEqual(agentCommand('codex', { prompt: 'P', model: 'gpt-5.5' }), { cmd: 'codex', args: ['exec', '--skip-git-repo-check', '-m', 'gpt-5.5', '-'], stdin: 'P' });
  assert.deepEqual(agentCommand('hermes', { prompt: 'Do it', model: 'ollama::qwen3.6:27b', platform: 'darwin' }),
    { cmd: 'hermes', args: ['chat', '-q', 'Do it', '-m', 'qwen3.6:27b', '--provider', 'ollama', '-Q'], stdin: null });
  assert.equal(agentCommand('hermes', { prompt: 'a\nb "c"', platform: 'win32' }).args[2], '"a b ”c”"', 'cmd.exe-safe on Windows');
  const oc = agentCommand('openclaw', { prompt: 'P', model: 'anthropic/claude-sonnet-4.5', timeoutS: 300 });
  assert.equal(oc.cmd, 'openclaw');
  assert.deepEqual([oc.args[0], oc.args[1], oc.args[2], oc.args[5], oc.args[6], oc.args[7], oc.args[8]], ['agent', '--agent', 'main', '--message-file', '-', '--timeout', '300']);
  assert.match(oc.args[4], /^jarvis-[0-9a-f-]{36}$/, 'a session of its own, never the user’s chats');
  assert.deepEqual(oc.args.slice(-2), ['--model', 'anthropic/claude-sonnet-4.5']);
  assert.ok(!oc.args.includes('--deliver'));
  assert.notEqual(agentCommand('openclaw', { prompt: 'P' }).args[4], oc.args[4], 'a fresh session each run');
  assert.equal(agentCommand('robot', { prompt: 'P' }), null);
});

/** A fake child process: answers `out` (or fails) when its stdin closes. */
function fakeSpawn({ out = 'answer', code = 0, err = '', hang = false, missing = false } = {}) {
  const spawned = [];
  const spawn = (cmd, args) => {
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.stdin = new EventEmitter();
    proc.stdin.end = (data) => {
      proc.input = data;
      if (missing) return setTimeout(() => proc.emit('error', new Error('ENOENT')), 1);
      if (hang) return;
      setTimeout(() => {
        if (out) proc.stdout.emit('data', Buffer.from(out));
        if (err) proc.stderr.emit('data', Buffer.from(err));
        proc.emit('close', code);
      }, 2);
    };
    proc.kill = () => setTimeout(() => proc.emit('close', null), 1);
    spawned.push({ cmd, args, proc });
    return proc;
  };
  return { spawn, spawned };
}

test('a run returns the answer (colours stripped) and registers its process for "stop"', async () => {
  const f = fakeSpawn({ out: '\x1b[32mThe answer.\x1b[0m\n' });
  const reg = [];
  const r = await runAgentCli('claude', { prompt: 'Q', spawn: f.spawn, spawnOptions: {}, register: (p) => reg.push(['+', p]), unregister: (p) => reg.push(['-', p]) });
  assert.equal(r.ok, true);
  assert.equal(r.text, 'The answer.');
  assert.equal(f.spawned[0].proc.input, 'Q\n');
  assert.deepEqual(reg.map(([op]) => op), ['+', '-']);
});

test('failures, timeouts and cancellations come back as results, never as throws', async () => {
  const failed = await runAgentCli('codex', { prompt: 'Q', spawn: fakeSpawn({ out: '', code: 1, err: 'line1\nAuth required: run codex login' }).spawn, spawnOptions: {} });
  assert.deepEqual([failed.ok, failed.error], [false, 'line1 Auth required: run codex login']);
  const missing = await runAgentCli('openclaw', { prompt: 'Q', spawn: fakeSpawn({ missing: true }).spawn, spawnOptions: {} });
  assert.match(missing.error, /openclaw not available/);
  const slow = await runAgentCli('claude', { prompt: 'Q', spawn: fakeSpawn({ hang: true }).spawn, spawnOptions: {}, timeoutMs: 20 });
  assert.deepEqual([slow.ok, slow.cancelled], [false, false]);
  assert.match(slow.error, /No answer within/);
  const ctrl = new AbortController();
  const pending = runAgentCli('claude', { prompt: 'Q', spawn: fakeSpawn({ hang: true }).spawn, spawnOptions: {}, signal: ctrl.signal });
  ctrl.abort();
  const stopped = await pending;
  assert.deepEqual([stopped.ok, stopped.cancelled, stopped.error], [false, true, 'Cancelled']);
  const unknown = await runAgentCli('robot', { prompt: 'Q' });
  assert.equal(unknown.ok, false);
});
