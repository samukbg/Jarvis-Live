import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPlan, parseJsonObject, planPrompt, runMultiAgent, subtaskPrompt, teamFor } from './multiAgent.js';

const AGENTS = [
  { id: 'gemini', name: 'Gemini', vendor: 'Google Antigravity', driven: true, models: ['gemini-3.8-flash-low', 'gemini-3.8-flash-high', 'gemini-3.1-pro-high'] },
  { id: 'claude', name: 'Claude', vendor: 'Anthropic Claude Code', driven: true, models: ['sonnet', 'opus', 'haiku'] },
  { id: 'hermes', name: 'Hermes', vendor: 'Nous Hermes Agent', driven: true, models: ['ollama::qwen3.6:27b'] },
  { id: 'gemini-cli', name: 'Gemini CLI', vendor: 'Google Gemini CLI', driven: false, models: [] },
];
const ORCH = { agent: 'claude', model: 'opus' };

test('the team: only the orchestrator’s company for "same", every driven agent for "mixed"', () => {
  assert.deepEqual(teamFor({ orchestrator: ORCH, scope: 'same', agents: AGENTS }).map((a) => a.id), ['claude']);
  assert.deepEqual(teamFor({ orchestrator: ORCH, scope: 'mixed', agents: AGENTS }).map((a) => a.id), ['claude', 'gemini', 'hermes']);
});

test('the planning prompt lists the team, its models and the scope rule', () => {
  const same = planPrompt({ task: 'Compare three CRMs', orchestrator: ORCH, scope: 'same', team: teamFor({ orchestrator: ORCH, scope: 'same', agents: AGENTS }), maxSubtasks: 4 });
  assert.match(same, /- claude — Anthropic Claude Code: coding.* — models: sonnet, opus, haiku/);
  assert.match(same, /All your sub-agents are Anthropic Claude Code: pick the model/);
  assert.doesNotMatch(same, /- gemini/);
  const mixed = planPrompt({ task: 'x', orchestrator: ORCH, scope: 'mixed', team: teamFor({ orchestrator: ORCH, scope: 'mixed', agents: AGENTS }), maxSubtasks: 3, hint: 'agy' });
  assert.match(mixed, /- gemini — Google's Antigravity agent/);
  assert.match(mixed, /2 to 3 subtasks/);
  assert.match(mixed, /suggested Antigravity/);
});

test('a plan is read out of prose or code fences', () => {
  assert.deepEqual(parseJsonObject('Sure!\n```json\n{"mode":"single"}\n```'), { mode: 'single' });
  assert.equal(parseJsonObject('no json here'), null);
  assert.equal(parseJsonObject('{broken'), null);
});

test('a plan is cleaned: known agents and models, unique ids, real dependencies, no cycles, capped', () => {
  const team = teamFor({ orchestrator: ORCH, scope: 'mixed', agents: AGENTS });
  const plan = cleanPlan({
    mode: 'team',
    subtasks: [
      { id: 'a', agent: 'agy', model: 'gemini-3.8-flash-low', title: 'Find the prices', task: 'Search prices', after: ['c'] },
      { id: 'b', agent: 'robot', model: 'x', title: 'Analyse', task: 'Analyse them', after: ['a', 'zzz', 'b'] },
      { id: 'a', agent: 'hermes', model: 'nope', title: 'Local notes', task: 'Read notes', after: [] },
      { id: 'c', agent: 'claude', model: 'haiku', title: 'Draft', task: 'Draft it', after: ['a'] },
      { id: 'd', agent: 'claude', task: '   ' },
      { id: 'e', agent: 'claude', task: 'Fifth', after: [] },
    ],
  }, { team, orchestrator: ORCH, defaults: { hermes: 'ollama::qwen3.6:27b' }, maxSubtasks: 4 });
  assert.equal(plan.mode, 'team');
  assert.deepEqual(plan.subtasks.map((s) => [s.id, s.agent, s.model]), [
    ['a', 'gemini', 'gemini-3.8-flash-low'],
    ['b', 'claude', 'opus'], // unknown agent → the orchestrator, with its model
    ['ax', 'hermes', 'ollama::qwen3.6:27b'], // duplicate id renamed, unknown model → the default
    ['c', 'claude', 'haiku'],
  ]);
  const deps = Object.fromEntries(plan.subtasks.map((s) => [s.id, s.after]));
  assert.deepEqual(deps.b, ['a'], 'unknown and self dependencies dropped');
  assert.ok(deps.a.length === 0 || deps.c.length === 0, 'the a ↔ c cycle is broken');
  assert.deepEqual(cleanPlan({ mode: 'single' }, { team, orchestrator: ORCH }), { mode: 'single' });
  assert.deepEqual(cleanPlan({ mode: 'team', subtasks: [{ agent: 'claude', task: 'only one' }] }, { team, orchestrator: ORCH }), { mode: 'single' }, 'one subtask = no team');
  assert.deepEqual(cleanPlan(null, { team, orchestrator: ORCH }), { mode: 'single' });
});

test("a subtask gets its instructions, the goal for context and its teammates' results", () => {
  const p = subtaskPrompt({
    task: 'Plan a trip to Lisbon',
    subtask: { title: 'Hotels', task: 'Find 3 hotels under 150 EUR' },
    inputs: [{ title: 'Dates', agent: 'gemini', ok: true, text: 'May 3 to 6' }, { title: 'Budget', agent: 'hermes', ok: false, error: 'timeout' }],
  });
  assert.match(p, /Your part: Hotels\.\n\nFind 3 hotels under 150 EUR/);
  assert.match(p, /overall goal, for context only — do just your part: Plan a trip to Lisbon/);
  assert.match(p, /### Dates \(Antigravity\)\nMay 3 to 6/);
  assert.match(p, /### Budget \(Hermes\)\n\(failed: timeout\)/);
});

/** A fake agent runner: the plan for 'plan', canned results per subtask, the answer for 'answer'. */
function fakeRun({ plan, results = {}, answer = 'FINAL ANSWER', delays = {} }) {
  const calls = [];
  let active = 0;
  let maxActive = 0;
  const run = async (agent, { prompt, model, purpose }) => {
    calls.push({ agent, model, purpose, prompt });
    if (purpose === 'plan') return typeof plan === 'string' ? { ok: true, text: plan, ms: 5 } : plan;
    if (purpose === 'answer') return typeof answer === 'string' ? { ok: true, text: answer, ms: 5 } : answer;
    active += 1;
    maxActive = Math.max(maxActive, active);
    const title = prompt.match(/Your part: (.+)\./)[1];
    await new Promise((r) => setTimeout(r, delays[title] ?? 20));
    active -= 1;
    return results[title] || { ok: true, text: `result of ${title}`, ms: 20 };
  };
  return { run, calls, maxActive: () => maxActive };
}
const TEAM_PLAN = JSON.stringify({
  mode: 'team',
  subtasks: [
    { id: 'web', agent: 'gemini', model: 'gemini-3.8-flash-low', title: 'Search the web', task: 'Find the facts' },
    { id: 'local', agent: 'hermes', title: 'Check local files', task: 'Read the notes' },
    { id: 'draft', agent: 'claude', model: 'sonnet', title: 'Write the draft', task: 'Write it', after: ['web', 'local'] },
  ],
});

test('a team runs in parallel, a dependent subtask gets its inputs, and the orchestrator answers', async () => {
  const f = fakeRun({ plan: TEAM_PLAN });
  const events = [];
  const busy = [];
  const out = await runMultiAgent({ task: 'Write a report', orchestrator: ORCH, scope: 'mixed', agents: AGENTS, defaults: { hermes: 'ollama::qwen3.6:27b' }, run: f.run, emit: (e) => events.push(e), onAgentBusy: (a, b) => busy.push([a, b]) });
  assert.equal(out.mode, 'team');
  assert.equal(out.text, 'FINAL ANSWER');
  assert.deepEqual(out.results.map((r) => [r.id, r.ok]), [['web', true], ['local', true], ['draft', true]]);
  assert.equal(f.maxActive(), 2, 'web and local together; draft after both');
  const draft = f.calls.find((c) => c.prompt.includes('Your part: Write the draft'));
  assert.match(draft.prompt, /### Search the web \(Antigravity\)\nresult of Search the web/);
  assert.equal(draft.model, 'sonnet');
  const answer = f.calls.find((c) => c.purpose === 'answer');
  assert.equal(answer.agent, 'claude');
  assert.equal(answer.model, 'opus', "the orchestrator's model answers");
  assert.match(answer.prompt, /### 3\. Write the draft — Claude \(sonnet\): done/);
  assert.deepEqual(events.map((e) => e.phase + (e.status ? `:${e.id}:${e.status}` : '')), [
    'planning', 'plan', 'subtask:web:running', 'subtask:local:running', 'subtask:web:done', 'subtask:local:done',
    'subtask:draft:running', 'subtask:draft:done', 'answering', 'done',
  ]);
  assert.deepEqual(events[1].subtasks.map((s) => [s.id, s.agent, s.status]), [['web', 'gemini', 'queued'], ['local', 'hermes', 'queued'], ['draft', 'claude', 'queued']]);
  assert.ok(events.every((e) => e.type === 'multi_agent' && e.runId === events[0].runId));
  assert.deepEqual(busy.filter(([, b]) => b).length, busy.filter(([, b]) => !b).length, 'every busy agent is freed');
});

test('a simple task, an unreadable plan or a failed planner stays with the orchestrator alone', async () => {
  for (const plan of ['{"mode":"single"}', 'I would just answer it.', { ok: false, text: '', error: 'claude not available', ms: 1 }]) {
    const events = [];
    const f = fakeRun({ plan });
    const out = await runMultiAgent({ task: 'Hi', orchestrator: ORCH, agents: AGENTS, run: f.run, emit: (e) => events.push(e) });
    assert.deepEqual(out, { mode: 'single' });
    assert.deepEqual(events.map((e) => e.phase), ['planning', 'single']);
    assert.equal(f.calls.length, 1);
  }
});

test("a failed subtask is reported; the answer says so; a team with no result doesn't call the orchestrator again", async () => {
  const partial = fakeRun({ plan: TEAM_PLAN, results: { 'Check local files': { ok: false, text: '', error: 'Hermes crashed', ms: 3 } } });
  const out = await runMultiAgent({ task: 'Write a report', orchestrator: ORCH, agents: AGENTS, run: partial.run });
  assert.equal(out.text, 'FINAL ANSWER');
  assert.match(partial.calls.find((c) => c.purpose === 'answer').prompt, /Check local files — Hermes.*: failed \(Hermes crashed\)/);
  assert.match(partial.calls.find((c) => c.prompt.includes('Your part: Write the draft')).prompt, /\(failed: Hermes crashed\)/);

  const fail = { ok: false, text: '', error: 'down', ms: 1 };
  const none = fakeRun({ plan: TEAM_PLAN, results: { 'Search the web': fail, 'Check local files': fail, 'Write the draft': fail } });
  const out2 = await runMultiAgent({ task: 'Write a report', orchestrator: ORCH, agents: AGENTS, run: none.run });
  assert.match(out2.text, /The team couldn't do it: Search the web \(Antigravity\): down/);
  assert.ok(!none.calls.some((c) => c.purpose === 'answer'));

  const noAnswer = fakeRun({ plan: TEAM_PLAN, answer: { ok: false, text: '', error: 'x', ms: 1 } });
  const out3 = await runMultiAgent({ task: 'Write a report', orchestrator: ORCH, agents: AGENTS, run: noAnswer.run });
  assert.match(out3.text, /Search the web:\nresult of Search the web/, "the orchestrator failed to answer: the team's results as they are");
});

test('cancelling stops the run: nothing new starts and no answer is written', async () => {
  const ctrl = new AbortController();
  const f = fakeRun({ plan: TEAM_PLAN, delays: { 'Search the web': 60, 'Check local files': 60 } });
  const events = [];
  setTimeout(() => ctrl.abort(), 30);
  const out = await runMultiAgent({ task: 'Write a report', orchestrator: ORCH, agents: AGENTS, run: f.run, signal: ctrl.signal, emit: (e) => events.push(e) });
  assert.equal(out.cancelled, true);
  assert.ok(!f.calls.some((c) => c.prompt.includes('Your part: Write the draft')));
  assert.ok(!f.calls.some((c) => c.purpose === 'answer'));
  assert.equal(events.at(-1).phase, 'cancelled');
});

test('"same" scope keeps every subtask with the orchestrator’s agent, on the models it chose', async () => {
  const plan = JSON.stringify({ mode: 'team', subtasks: [
    { id: 'a', agent: 'claude', model: 'haiku', title: 'Quick lookup', task: 'a' },
    { id: 'b', agent: 'gemini', model: 'gemini-3.1-pro-high', title: 'Deep dive', task: 'b' },
  ] });
  const f = fakeRun({ plan });
  const out = await runMultiAgent({ task: 't', orchestrator: ORCH, scope: 'same', agents: AGENTS, run: f.run });
  assert.deepEqual(out.results.map((r) => [r.agent, r.model]), [['claude', 'haiku'], ['claude', 'opus']]);
});
