// The multi-agent orchestrator. With the apps' "Multi-agent" switch on, the agent picked in the
// model selector (and its model) is the orchestrator of every delegated task:
//   1. plan — it decides whether the task needs a team and, if so, splits it into self-contained
//      subtasks, each for the agent and model that fits it best: sub-agents of its own company
//      only (scope 'same': Claude → sonnet / opus / haiku) or any agent installed on this
//      computer (scope 'mixed': Claude, Antigravity, Hermes, Codex, OpenClaw);
//   2. run — subtasks run in parallel (a subtask that needs another's result waits for it);
//   3. answer — it writes the final answer from its team's results.
// A simple task (or a plan that can't be read) stays with the orchestrator alone: { mode: 'single' }.
// `run(agentId, { prompt, model, purpose, signal })` runs one agent (agents/agentCli.js);
// `emit(event)` reports progress to the apps ({ type: 'multi_agent', phase, runId, … }).
import crypto from 'node:crypto';

export const SCOPES = ['same', 'mixed'];

/** What each agent is good at: the planner reads it to assign subtasks. */
export const AGENT_STRENGTHS = {
  gemini: "Google's Antigravity agent: web search and browsing, computer use, Google services, quick research",
  claude: 'Anthropic Claude Code: coding, careful reasoning and analysis, writing and editing documents',
  codex: 'OpenAI Codex: coding, refactors, scripts, running and fixing tests',
  hermes: "Nous Hermes Agent: this computer's terminal, files and web tools, with local or open models (private tasks)",
  openclaw: "OpenClaw: the user's personal assistant — messaging channels, personal automations and skills",
};
const NAMES = { gemini: 'Antigravity', claude: 'Claude', codex: 'Codex', hermes: 'Hermes', openclaw: 'OpenClaw' };
export const agentName = (id) => NAMES[id] || id;
export const normalizeAgent = (id) => (['agy', 'antigravity', 'nexus'].includes(String(id || '').toLowerCase()) ? 'gemini' : String(id || '').toLowerCase());

const MAX_TASK = 6000;
const MAX_RESULT_FOR_TEAMMATE = 4000;
const MAX_RESULT_FOR_ANSWER = 6000;
const MAX_MODELS_SHOWN = 8;
const clip = (s, n) => (String(s || '').length > n ? `${String(s).slice(0, n)}\n[…cut]` : String(s || ''));

/** The agents the orchestrator may use: only its own for 'same', every driven one for 'mixed'. */
export function teamFor({ orchestrator, scope, agents }) {
  const driven = agents.filter((a) => a.driven !== false).map((a) => ({ ...a, id: normalizeAgent(a.id) }));
  const own = driven.filter((a) => a.id === orchestrator.agent);
  return scope === 'same' ? own : [...own, ...driven.filter((a) => a.id !== orchestrator.agent)];
}

export function planPrompt({ task, orchestrator, scope, team, maxSubtasks, hint }) {
  const list = team.map((a) => {
    const models = (a.models || []).slice(0, MAX_MODELS_SHOWN);
    return `- ${a.id} — ${AGENT_STRENGTHS[a.id] || a.vendor || a.name}${models.length ? ` — models: ${models.join(', ')}` : ''}`;
  }).join('\n');
  const own = team.find((a) => a.id === orchestrator.agent);
  return [
    'You are the orchestrator of a team of AI agents working for the user of JARVIS, their personal assistant. Decide how this task gets done — do not do it yourself now.',
    `The task:\n"""\n${clip(task, MAX_TASK)}\n"""`,
    `Agents you can give work to (id — strengths — models):\n${list}`,
    scope === 'same'
      ? `All your sub-agents are ${own?.vendor || agentName(orchestrator.agent)}: pick the model that fits each subtask (a fast one for simple lookups, a strong one for hard reasoning or code).`
      : 'Give each subtask to the agent (and model) best suited to it; spread work across agents when it helps.',
    hint ? `The user's assistant suggested ${agentName(normalizeAgent(hint))} for this task: prefer it where it fits.` : '',
    [
      'Rules:',
      '- If the task is simple, conversational, or one step a single agent does well, answer {"mode":"single"}.',
      `- Otherwise split it into 2 to ${maxSubtasks} subtasks that run in parallel. Use "after" only when a subtask truly needs another's result.`,
      '- Each subtask is self-contained: its agent sees only its own instructions, plus the results of the subtasks in its "after".',
      '- Nobody can answer questions during the work: put everything an agent needs in its task.',
      "- Don't add a subtask that only combines or summarizes the others: you write the final answer from all their results yourself.",
    ].join('\n'),
    'Answer with JSON only — no prose, no code fences:\n{"mode":"team","subtasks":[{"id":"a","agent":"<agent id>","model":"<model>","title":"<3 to 6 words>","task":"<complete instructions>","after":[]}]}',
  ].filter(Boolean).join('\n\n');
}

/** The first JSON object in an agent's reply (it may wrap it in prose or code fences), or null. */
export function parseJsonObject(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * A plan the orchestrator wrote, checked: known agents only (else the orchestrator's), a model the
 * agent offers (else its default), unique ids, dependencies on earlier-known subtasks only (a
 * cycle is broken), at most `maxSubtasks`. → { mode: 'single' } or { mode: 'team', subtasks }.
 */
export function cleanPlan(raw, { team, orchestrator, defaults = {}, maxSubtasks = 4 }) {
  if (!raw || raw.mode !== 'team' || !Array.isArray(raw.subtasks)) return { mode: 'single' };
  const byId = new Map(team.map((a) => [a.id, a]));
  const seen = new Set();
  const subtasks = [];
  for (const [i, s] of raw.subtasks.entries()) {
    if (subtasks.length >= maxSubtasks || !s || typeof s.task !== 'string' || !s.task.trim()) continue;
    let id = typeof s.id === 'string' && /^[\w-]{1,24}$/.test(s.id) ? s.id : `s${i + 1}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    const agent = byId.has(normalizeAgent(s.agent)) ? normalizeAgent(s.agent) : orchestrator.agent;
    const models = byId.get(agent)?.models || [];
    const fallback = agent === orchestrator.agent ? orchestrator.model : defaults[agent];
    const model = typeof s.model === 'string' && models.includes(s.model) ? s.model : fallback || models[0] || null;
    subtasks.push({
      id, agent, model,
      title: String(s.title || s.task).replace(/\s+/g, ' ').trim().slice(0, 60),
      task: s.task.trim().slice(0, MAX_TASK),
      after: Array.isArray(s.after) ? s.after.filter((d) => typeof d === 'string') : [],
    });
  }
  if (subtasks.length < 2) return { mode: 'single' };
  const ids = new Set(subtasks.map((s) => s.id));
  for (const s of subtasks) s.after = [...new Set(s.after.filter((d) => d !== s.id && ids.has(d)))];
  breakCycles(subtasks);
  return { mode: 'team', subtasks };
}

/** Drops the dependencies of any subtask caught in a cycle (it then runs with the first wave). */
function breakCycles(subtasks) {
  const byId = new Map(subtasks.map((s) => [s.id, s]));
  const state = new Map();
  const visit = (s) => {
    if (state.get(s.id) === 'done') return false;
    if (state.get(s.id) === 'open') return true;
    state.set(s.id, 'open');
    for (const d of s.after) {
      if (visit(byId.get(d))) {
        s.after = [];
        break;
      }
    }
    state.set(s.id, 'done');
    return false;
  };
  for (const s of subtasks) visit(s);
}

export function subtaskPrompt({ task, subtask, inputs }) {
  const parts = [
    `You are one agent of a team working on a task for the user. Your part: ${subtask.title}.`,
    subtask.task,
    `(The team's overall goal, for context only — do just your part: ${clip(task, 1500)})`,
  ];
  if (inputs.length) {
    parts.push(`What your teammates found, which you need:\n${inputs.map((r) => `### ${r.title} (${agentName(r.agent)})\n${r.ok ? clip(r.text, MAX_RESULT_FOR_TEAMMATE) : `(failed: ${r.error})`}`).join('\n\n')}`);
  }
  parts.push('Do your part completely and answer with its result. Ask no questions: nobody can answer them during the work.');
  return parts.join('\n\n');
}

export function answerPrompt({ task, results, voice }) {
  return [
    `You orchestrated a team of AI agents for this task from the user:\n"""\n${clip(task, MAX_TASK)}\n"""`,
    `Their results:\n\n${results.map((r, i) => `### ${i + 1}. ${r.title} — ${agentName(r.agent)}${r.model ? ` (${r.model})` : ''}: ${r.ok ? 'done' : `failed (${r.error})`}\n${r.ok ? clip(r.text, MAX_RESULT_FOR_ANSWER) : ''}`).join('\n\n')}`,
    'Write the final answer for the user from these results: complete, accurate and well organized. Say plainly if a part failed. Do not describe how the team worked unless it matters to the user.',
    voice ? 'It will be spoken aloud: short natural sentences, no markdown, no lists of links.' : '',
  ].filter(Boolean).join('\n\n');
}

/**
 * Orchestrates one task → { mode: 'single' } (the caller runs it with the orchestrator alone) or
 * { mode: 'team', text, results, cancelled, ms }.
 */
export async function runMultiAgent({
  task, orchestrator, scope = 'mixed', agents, defaults = {}, run, emit = () => {}, onAgentBusy = () => {},
  signal, voice = false, hint = null, maxSubtasks = 4, concurrency = 4, now = Date.now,
}) {
  const started = now();
  const runId = crypto.randomUUID().slice(0, 8);
  const orch = { agent: normalizeAgent(orchestrator.agent), model: orchestrator.model || null };
  const team = teamFor({ orchestrator: orch, scope: SCOPES.includes(scope) ? scope : 'mixed', agents });
  if (!team.some((a) => a.id === orch.agent)) return { mode: 'single' };
  const base = { type: 'multi_agent', runId, orchestrator: orch, scope, voice };

  emit({ ...base, phase: 'planning', task: clip(task, 300) });
  onAgentBusy(orch.agent, true);
  const planned = await run(orch.agent, { prompt: planPrompt({ task, orchestrator: orch, scope, team, maxSubtasks, hint }), model: orch.model, purpose: 'plan', signal });
  onAgentBusy(orch.agent, false);
  if (planned.cancelled || signal?.aborted) {
    emit({ ...base, phase: 'cancelled', ms: now() - started });
    return { mode: 'team', text: '', results: [], cancelled: true, ms: now() - started };
  }
  const plan = planned.ok ? cleanPlan(parseJsonObject(planned.text), { team, orchestrator: orch, defaults, maxSubtasks }) : { mode: 'single' };
  if (plan.mode !== 'team') {
    emit({ ...base, phase: 'single', ms: now() - started, reason: planned.ok ? 'simple task' : planned.error });
    return { mode: 'single' };
  }
  emit({ ...base, phase: 'plan', subtasks: plan.subtasks.map(({ id, agent, model, title, after }) => ({ id, agent, model, title, after, status: 'queued' })) });

  const results = new Map();
  const running = new Map();
  const pending = [...plan.subtasks];
  const startOne = (s) => {
    const inputs = s.after.map((d) => results.get(d)).filter(Boolean);
    emit({ ...base, phase: 'subtask', id: s.id, status: 'running' });
    onAgentBusy(s.agent, true);
    const p = run(s.agent, { prompt: subtaskPrompt({ task, subtask: s, inputs }), model: s.model, purpose: 'subtask', signal }).then((r) => {
      onAgentBusy(s.agent, false);
      const result = { ...s, ok: !!r.ok, text: r.text || '', error: r.error || null, ms: r.ms };
      results.set(s.id, result);
      running.delete(s.id);
      emit({ ...base, phase: 'subtask', id: s.id, status: r.cancelled ? 'cancelled' : r.ok ? 'done' : 'failed', ms: r.ms, preview: clip((r.ok ? r.text : r.error) || '', 280), error: r.ok ? null : r.error });
    });
    running.set(s.id, p);
  };
  while (pending.length || running.size) {
    if (signal?.aborted) break;
    for (const s of [...pending]) {
      if (running.size >= concurrency) break;
      if (s.after.every((d) => results.has(d))) {
        pending.splice(pending.indexOf(s), 1);
        startOne(s);
      }
    }
    if (!running.size) break; // nothing can start (shouldn't happen: cycles are broken)
    await Promise.race(running.values());
  }
  await Promise.allSettled(running.values());
  const ordered = plan.subtasks.map((s) => results.get(s.id) || { ...s, ok: false, text: '', error: 'Not run' });
  if (signal?.aborted) {
    emit({ ...base, phase: 'cancelled', ms: now() - started });
    return { mode: 'team', text: '', results: ordered, cancelled: true, ms: now() - started };
  }

  let text;
  if (!ordered.some((r) => r.ok)) {
    text = `The team couldn't do it: ${ordered.map((r) => `${r.title} (${agentName(r.agent)}): ${r.error}`).join('; ')}.`;
  } else {
    emit({ ...base, phase: 'answering' });
    onAgentBusy(orch.agent, true);
    const answer = await run(orch.agent, { prompt: answerPrompt({ task, results: ordered, voice }), model: orch.model, purpose: 'answer', signal });
    onAgentBusy(orch.agent, false);
    if (answer.cancelled || signal?.aborted) {
      emit({ ...base, phase: 'cancelled', ms: now() - started });
      return { mode: 'team', text: '', results: ordered, cancelled: true, ms: now() - started };
    }
    text = answer.ok ? answer.text : ordered.filter((r) => r.ok).map((r) => `${r.title}:\n${r.text}`).join('\n\n');
  }
  emit({ ...base, phase: 'done', ms: now() - started, ok: ordered.some((r) => r.ok) });
  return { mode: 'team', text, results: ordered, cancelled: false, ms: now() - started };
}
