// The team at work on the latest delegated task (Multi-agent switch on): the orchestrator, each
// sub-agent's part, model and progress. Under the header, gone 10 s after the run ends.
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Circle, Loader2, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStore, type MultiAgentRun, type MultiAgentSubtask } from '../store';
import { alpha, palette, spring } from '../ui';
import { agentMeta } from './status';

const AGENT_LABEL: Record<string, string> = { gemini: 'Antigravity', agy: 'Antigravity', claude: 'Claude', hermes: 'Hermes', codex: 'Codex', openclaw: 'OpenClaw' };
export const agentLabel = (id: string) => AGENT_LABEL[id] ?? (id ? id[0].toUpperCase() + id.slice(1) : 'Agent');
const seconds = (ms?: number) => (ms == null ? '' : `${Math.max(1, Math.round(ms / 1000))} s`);

export function runHeadline(run: MultiAgentRun): string {
  const who = agentLabel(run.orchestrator.agent);
  switch (run.phase) {
    case 'planning': return `${who} is planning the team…`;
    case 'plan': {
      const done = run.subtasks.filter((t) => t.status === 'done' || t.status === 'failed').length;
      return `Team at work · ${done}/${run.subtasks.length}`;
    }
    case 'answering': return `${who} is writing the answer…`;
    case 'cancelled': return 'Stopped';
    default: return `Done in ${seconds((run.endedAt ?? Date.now()) - run.startedAt)}`;
  }
}

function StatusIcon({ status, color }: { status: MultiAgentSubtask['status']; color: string }) {
  if (status === 'running') return <Loader2 size={15} className="animate-spin" style={{ color }} aria-label="Working" />;
  if (status === 'done') return <Check size={15} style={{ color: palette.success }} aria-label="Done" />;
  if (status === 'failed') return <X size={15} style={{ color: palette.listening }} aria-label="Failed" />;
  if (status === 'cancelled') return <X size={15} style={{ color: palette.textTertiary }} aria-label="Stopped" />;
  return <Circle size={11} style={{ color: palette.textTertiary }} aria-label="Waiting" />;
}

export function MultiAgentRunCard() {
  const run = useStore((s) => s.multiAgentRun);
  const dismiss = useStore((s) => s.dismissMultiAgentRun);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!run) return;
    if (run.phase === 'done' || run.phase === 'cancelled') {
      const t = setTimeout(dismiss, 10_000);
      return () => clearTimeout(t);
    }
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [run, dismiss]);
  const orch = run ? agentMeta(run.orchestrator.agent === 'gemini' ? 'agy' : run.orchestrator.agent) : null;

  return (
    <AnimatePresence>
      {run && orch && (
        <motion.section
          key={run.runId}
          aria-live="polite"
          aria-label="Multi-agent team"
          initial={{ opacity: 0, y: -8, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -6, scale: 0.98 }}
          transition={spring.snappy}
          className="glass shadow-float absolute right-4 top-[calc(100%+10px)] z-40 w-[min(380px,calc(100vw-32px))] rounded-[20px] p-3 md:right-6"
        >
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px]" style={{ background: alpha(palette.violet, 36), color: palette.violet }}><Users size={15} /></span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate t-subhead">{runHeadline(run)}</div>
              <div className="truncate t-caption" style={{ color: palette.textTertiary }}>
                Orchestrator: {agentLabel(run.orchestrator.agent)}{run.orchestrator.model ? ` · ${run.orchestrator.model}` : ''} · {run.scope === 'same' ? 'same company' : 'any agent'}
              </div>
            </div>
            <button onClick={dismiss} aria-label="Hide the team" className="grid h-8 w-8 shrink-0 place-items-center rounded-full transition-colors hover:bg-[rgba(148,210,255,0.08)]" style={{ color: palette.textTertiary }}>
              <X size={15} />
            </button>
          </div>
          {run.subtasks.length > 0 && (
            <ul className="mt-2.5 space-y-1">
              {run.subtasks.map((t) => {
                const meta = agentMeta(t.agent === 'gemini' ? 'agy' : t.agent);
                const Icon = meta.icon;
                return (
                  <li key={t.id} title={t.preview || t.error || undefined} className="flex items-center gap-2.5 rounded-[12px] px-1.5 py-1.5" style={t.status === 'running' ? { background: alpha(meta.color, 18) } : undefined}>
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[9px]" style={{ background: alpha(meta.color, 34), color: meta.color }}><Icon size={13} /></span>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate t-footnote" style={{ color: palette.text }}>{t.title}</span>
                      <span className="block truncate t-caption" style={{ color: palette.textTertiary }}>
                        {agentLabel(t.agent)}{t.model ? ` · ${t.model}` : ''}{t.status === 'failed' && t.error ? ` · ${t.error}` : ''}
                      </span>
                    </span>
                    <span className="shrink-0 t-caption tabular" style={{ color: palette.textTertiary }}>{t.status === 'done' || t.status === 'failed' ? seconds(t.ms) : ''}</span>
                    <StatusIcon status={t.status} color={meta.color} />
                  </li>
                );
              })}
            </ul>
          )}
        </motion.section>
      )}
    </AnimatePresence>
  );
}
