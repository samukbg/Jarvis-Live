// Quick actions the apps offer (Command screen): flushing this server's caches and its logs.
import fs from 'fs';
import path from 'path';

// Logs a client may ask for by name; anything else gets the server log.
export const LOG_FILES = ['backend.log', 'live_avatar.log', 'live_avatar_renderer.log', 'live_avatar_setup.log', 'frontend.log', 'voice_server.log', 'voice_server_setup.log', 'jarvis-app.log'];

/**
 * Where a log lives. The installed app (JARVIS_HOME) writes the server's console to
 * <home>/logs/jarvis-server.log and the desktop app's own to jarvis-app.log; a checkout
 * (the GPU servers' boot.bat) writes <repo>/backend.log and friends.
 */
export function resolveLogFile(name, { home, root, exists = fs.existsSync } = {}) {
  const wanted = LOG_FILES.includes(name) ? name : 'backend.log';
  const candidates = [];
  if (home) {
    if (wanted === 'backend.log') candidates.push(path.join(home, 'logs', 'jarvis-server.log'));
    candidates.push(path.join(home, 'logs', wanted));
  }
  if (root) candidates.push(path.join(root, wanted));
  const file = candidates.find((f) => exists(f));
  return file ? { file, name: wanted === 'backend.log' && home ? 'jarvis-server.log' : wanted } : { file: null, name: wanted };
}

/**
 * Ollama keeps models in memory after use: ask each server for the loaded ones and unload them
 * (keep_alive 0). Returns the names unloaded. Servers that don't answer are skipped.
 */
export async function unloadOllamaModels(servers, { fetchImpl = fetch, timeoutMs = 4000 } = {}) {
  const unloaded = [];
  await Promise.all([...new Set(servers)].map(async (url) => {
    const base = String(url).replace(/\/+$/, '');
    const ps = await fetchImpl(`${base}/api/ps`, { signal: AbortSignal.timeout(timeoutMs) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    for (const m of ps?.models ?? []) {
      const name = m.name || m.model;
      if (!name) continue;
      const ok = await fetchImpl(`${base}/api/generate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: name, keep_alive: 0 }), signal: AbortSignal.timeout(timeoutMs),
      }).then((r) => r.ok).catch(() => false);
      if (ok && !unloaded.includes(name)) unloaded.push(name);
    }
  }));
  return unloaded;
}

/**
 * Flush cache: forget what this server cached (cards' lookups, news, wallet, agents, avatars),
 * unload the models Ollama holds in memory, then fetch the news and wallet again.
 * `steps` maps a label to a function that clears it; a failing step is reported, not fatal.
 */
export async function flushCaches({ steps, ollamaServers = [], unload = unloadOllamaModels, refresh = [] }) {
  const cleared = [];
  const failed = [];
  for (const [label, clear] of Object.entries(steps)) {
    try { await clear(); cleared.push(label); } catch { failed.push(label); }
  }
  const models = await unload(ollamaServers).catch(() => []);
  await Promise.allSettled(refresh.map((fn) => fn()));
  const parts = [`Cleared ${cleared.join(', ') || 'nothing'}`];
  if (models.length) parts.push(`unloaded ${models.length === 1 ? models[0] : `${models.length} models`} from memory`);
  if (failed.length) parts.push(`couldn't clear ${failed.join(', ')}`);
  return { cleared, failed, models, msg: `${parts.join('; ')}.` };
}
