// One agent CLI run for the multi-agent orchestrator (agents/multiAgent.js): the command line of
// each driven agent for one prompt and one model, run quietly (nothing broadcast or spoken: the
// orchestrator reports progress itself), its answer back as text. Every run starts a fresh
// session — sub-agents working in parallel never share Hermes's 'jarvis' conversation or the
// user's OpenClaw chats.
import crypto from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import { agyModelArgs } from './agyModel.js';
import { splitHermesModel } from './hermesModel.js';
import { agentSpawnOptions, getCrossPlatformCommand, safeCliName, shellArg } from '../shared/osUtils.js';

const ANSI = /\x1b\[[0-9;?]*[a-zA-Z]/g;

/**
 * The command for one run: { cmd, args, stdin }. `model`: this agent's model id (as GET /api/agents
 * lists it); `agyModels`: agy's ids (the effort suffix is resolved against them); `effort`: agy's
 * effort for voice runs; `timeoutS`: OpenClaw's own per-attempt timeout.
 */
export function agentCommand(agentId, { prompt, model = null, agyModels = [], effort, timeoutS = 900, platform = process.platform } = {}) {
  const m = safeCliName(model);
  const arg = (v) => shellArg(v, platform);
  switch (agentId) {
    case 'gemini':
    case 'agy':
      return { cmd: 'agy', args: ['--dangerously-skip-permissions', ...agyModelArgs(m, agyModels, { effort })], stdin: prompt };
    case 'claude':
      return { cmd: 'claude', args: ['--dangerously-skip-permissions', '-p', '--output-format', 'text', '--model', arg(m || 'sonnet')], stdin: prompt };
    case 'codex':
      return { cmd: 'codex', args: ['exec', '--skip-git-repo-check', ...(m ? ['-m', arg(m)] : []), '-'], stdin: prompt };
    case 'openclaw':
      // One turn through the user's OpenClaw Gateway (their logins), in a session of its own;
      // the reply is printed, never delivered to a channel (no --deliver).
      return {
        cmd: 'openclaw',
        args: ['agent', '--agent', 'main', '--session-id', `jarvis-${crypto.randomUUID()}`, '--message-file', '-', '--timeout', String(timeoutS), ...(m ? ['--model', arg(m)] : [])],
        stdin: prompt,
      };
    case 'hermes': {
      const h = splitHermesModel(m);
      const args = ['chat', '-q', arg(prompt)];
      if (h.model) args.push('-m', arg(h.model));
      if (h.provider) args.push('--provider', arg(h.provider));
      args.push('-Q');
      return { cmd: 'hermes', args, stdin: null };
    }
    default:
      return null;
  }
}

/**
 * Runs one agent to completion → { ok, text, error, ms, cancelled }. Never throws. `register` /
 * `unregister` put the process in the server's set (a new command or "stop" kills it); `signal`
 * aborts it; `timeoutMs` kills it.
 */
export function runAgentCli(agentId, { prompt, model, agyModels, effort, timeoutMs = 15 * 60_000, signal, register = () => {}, unregister = () => {}, spawn = nodeSpawn, spawnOptions = agentSpawnOptions() } = {}) {
  const started = Date.now();
  const command = agentCommand(agentId, { prompt, model, agyModels, effort, timeoutS: Math.ceil(timeoutMs / 1000) });
  if (!command) return Promise.resolve({ ok: false, text: '', error: `Unknown agent ${agentId}`, ms: 0, cancelled: false });
  return new Promise((resolve) => {
    let proc;
    let out = '';
    let err = '';
    let timedOut = false;
    let done = false;
    let timer = null;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      if (proc) unregister(proc);
      resolve({ ms: Date.now() - started, ...r });
    };
    const onAbort = () => { if (proc) { proc.killedByUser = true; proc.kill('SIGTERM'); } };
    try {
      proc = spawn(getCrossPlatformCommand(command.cmd), command.args, spawnOptions);
    } catch (e) {
      return finish({ ok: false, text: '', error: `${command.cmd}: ${e.message}`, cancelled: false });
    }
    register(proc);
    timer = setTimeout(() => { timedOut = true; proc.kill('SIGTERM'); }, timeoutMs);
    if (signal?.aborted) onAbort();
    signal?.addEventListener?.('abort', onAbort, { once: true });
    proc.stdout?.on('data', (d) => { out += d.toString(); });
    proc.stderr?.on('data', (d) => { err += d.toString(); if (err.length > 20_000) err = err.slice(-10_000); });
    proc.on('error', (e) => finish({ ok: false, text: '', error: `${command.cmd} not available: ${e.message}`, cancelled: false }));
    proc.on('close', (code) => {
      const text = out.replace(ANSI, '').trim();
      if (proc.killedByUser || signal?.aborted) return finish({ ok: false, text, error: 'Cancelled', cancelled: true });
      if (timedOut) return finish({ ok: false, text, error: `No answer within ${Math.round(timeoutMs / 1000)} s`, cancelled: false });
      if (code !== 0 && !text) return finish({ ok: false, text: '', error: (err.replace(ANSI, '').trim().split('\n').slice(-3).join(' ') || `exit ${code}`).slice(0, 400), cancelled: false });
      finish({ ok: !!text, text, error: text ? null : 'Empty answer', cancelled: false });
    });
    proc.stdin?.on('error', () => {});
    if (command.stdin != null) proc.stdin?.end(`${command.stdin}\n`);
    else proc.stdin?.end();
  });
}
