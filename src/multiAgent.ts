// The Multi-agent switch and the team at work on a delegated task, as the backend reports them
// (backend agents/multiAgent.js: { type: 'multi_agent', phase, runId, … } events). No imports: tested alone.

/** The Multi-agent switch: the selected agent orchestrates a team (backend agents/multiAgent.js). */
export type MultiAgentScope = 'same' | 'mixed';
export interface MultiAgentSettings { on: boolean; scope: MultiAgentScope }
export interface MultiAgentSubtask {
  id: string; agent: string; model: string | null; title: string; after: string[];
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; ms?: number; preview?: string; error?: string | null;
}
/** The team working on the latest delegated task, as the backend reports it ({ type: 'multi_agent' }). */
export interface MultiAgentRun {
  runId: string; orchestrator: { agent: string; model: string | null }; scope: MultiAgentScope;
  phase: 'planning' | 'plan' | 'answering' | 'done' | 'cancelled'; subtasks: MultiAgentSubtask[];
  startedAt: number; endedAt?: number; ok?: boolean;
}

/** The team's state after one { type: 'multi_agent' } event (a new run replaces the last one). */
export function nextMultiAgentRun(run: MultiAgentRun | null, e: any): MultiAgentRun | null {
  if (!e || typeof e.runId !== 'string') return run;
  if (e.phase === 'planning') {
    return { runId: e.runId, orchestrator: e.orchestrator || { agent: '', model: null }, scope: e.scope === 'same' ? 'same' : 'mixed', phase: 'planning', subtasks: [], startedAt: Date.now() };
  }
  if (!run || run.runId !== e.runId) return run;
  switch (e.phase) {
    case 'single': return null; // the orchestrator kept the task to itself
    case 'plan': return { ...run, phase: 'plan', subtasks: (e.subtasks || []).map((t: MultiAgentSubtask) => ({ ...t, status: 'queued' as const })) };
    case 'subtask': return { ...run, subtasks: run.subtasks.map((t) => (t.id === e.id ? { ...t, status: e.status, ms: e.ms ?? t.ms, preview: e.preview ?? t.preview, error: e.error ?? null } : t)) };
    case 'answering': return { ...run, phase: 'answering' };
    case 'done': return { ...run, phase: 'done', endedAt: Date.now(), ok: e.ok !== false };
    case 'cancelled': return { ...run, phase: 'cancelled', endedAt: Date.now(), subtasks: run.subtasks.map((t) => (t.status === 'running' || t.status === 'queued' ? { ...t, status: 'cancelled' as const } : t)) };
    default: return run;
  }
}
