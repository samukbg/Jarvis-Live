import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextMultiAgentRun } from '../multiAgent.ts';

const base = { type: 'multi_agent', runId: 'r1', orchestrator: { agent: 'claude', model: 'opus' }, scope: 'mixed' };

test('a run follows the backend: planning, the plan, each sub-agent, the answer, done', () => {
  let run = nextMultiAgentRun(null, { ...base, phase: 'planning' });
  assert.equal(run?.phase, 'planning');
  assert.deepEqual(run?.orchestrator, { agent: 'claude', model: 'opus' });
  run = nextMultiAgentRun(run, { ...base, phase: 'plan', subtasks: [
    { id: 'a', agent: 'gemini', model: 'gemini-4-neon-low', title: 'Web search', after: [] },
    { id: 'b', agent: 'claude', model: 'haiku', title: 'Draft', after: ['a'] },
  ] });
  assert.deepEqual(run?.subtasks.map((t) => t.status), ['queued', 'queued']);
  run = nextMultiAgentRun(run, { ...base, phase: 'subtask', id: 'a', status: 'running' });
  run = nextMultiAgentRun(run, { ...base, phase: 'subtask', id: 'a', status: 'done', ms: 20700, preview: 'Lisbon 18°C' });
  run = nextMultiAgentRun(run, { ...base, phase: 'subtask', id: 'b', status: 'failed', ms: 900, error: 'claude not available' });
  assert.deepEqual(run?.subtasks.map((t) => [t.status, t.ms, t.error ?? null]), [['done', 20700, null], ['failed', 900, 'claude not available']]);
  run = nextMultiAgentRun(run, { ...base, phase: 'answering' });
  assert.equal(run?.phase, 'answering');
  run = nextMultiAgentRun(run, { ...base, phase: 'done', ok: true });
  assert.equal(run?.phase, 'done');
  assert.ok(run?.endedAt);
});

test("a task the orchestrator keeps clears the card; another run's events are ignored; a stop marks the rest", () => {
  const planning = nextMultiAgentRun(null, { ...base, phase: 'planning' });
  assert.equal(nextMultiAgentRun(planning, { ...base, phase: 'single' }), null);
  const other = nextMultiAgentRun(planning, { ...base, runId: 'r2', phase: 'answering' });
  assert.equal(other, planning);
  let run = nextMultiAgentRun(planning, { ...base, phase: 'plan', subtasks: [{ id: 'a', agent: 'hermes', model: null, title: 'x', after: [] }, { id: 'b', agent: 'codex', model: null, title: 'y', after: [] }] });
  run = nextMultiAgentRun(run, { ...base, phase: 'subtask', id: 'a', status: 'done', ms: 5 });
  run = nextMultiAgentRun(run, { ...base, phase: 'cancelled' });
  assert.deepEqual(run?.subtasks.map((t) => t.status), ['done', 'cancelled']);
  const next = nextMultiAgentRun(run, { ...base, runId: 'r3', phase: 'planning' });
  assert.equal(next?.runId, 'r3', 'a new run replaces the last one');
  assert.equal(nextMultiAgentRun(next, { nonsense: true }), next);
});
