// Settings → Integrations → Biometrics: where the Command screen's health panel gets its data.
// The phone app syncs Apple Health / Health Connect on its own (POST /api/health/sync); here a
// .json export can be imported instead (the same as dropping health_export.json in the data dir).
import React, { useRef, useState } from 'react';
import { HeartPulse, Loader2, Upload } from 'lucide-react';
import { useStore, API_KEY, BACKEND_HTTP } from '../store';
import { Pressable, alpha, palette } from '../ui';
import { Section } from './SettingsSection';

const MAX_BYTES = 1024 * 1024;

export const HealthSettings: React.FC = () => {
  const health = useStore((s) => s.health);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (file.size > MAX_BYTES) { setError('That file is too large for a health export (1 MB at most).'); return; }
    setBusy(true);
    try {
      let body: unknown;
      try { body = JSON.parse(await file.text()); } catch { throw new Error('That file isn’t JSON.'); }
      const res = await fetch(`${BACKEND_HTTP}/api/health/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': API_KEY },
        body: JSON.stringify({ ...(body as object), source: 'File' }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `Import failed (${res.status})`);
      useStore.setState({ health: out.data });
    } catch (e) {
      setError((e as Error).message || 'Import failed.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const synced = health.connected && health.synced_at
    ? `Last update ${new Date(health.synced_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${health.source ? ` · ${health.source}` : ''}${health.device ? ` (${health.device})` : ''}`
    : 'No health data yet.';

  return (
    <Section title="Biometrics">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[12px]" style={{ background: alpha(palette.listening, 34), color: palette.listening }}><HeartPulse size={18} /></span>
        <div className="t-footnote" style={{ color: palette.textSecondary }}>
          Turn on <b>Biometrics</b> in the Jarvis Live app on your iPhone or Android phone (Settings → Integrations): it sends your
          sleep, HRV, resting heart rate, steps and activity from Apple Health or Health Connect, including your watch's, to this
          computer on its own. Or import a .json export here.
        </div>
      </div>
      <div className="t-footnote" style={{ color: palette.textTertiary }}>{synced}</div>
      <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => importFile(e.target.files?.[0])} />
      <Pressable onClick={() => fileRef.current?.click()} disabled={busy} aria-label="Import a .json file"
        className="flex w-fit items-center gap-2 rounded-full px-3.5 py-2 t-subhead" style={{ background: palette.surfaceRaised, color: palette.text }}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} Import a .json file
      </Pressable>
      <div className="t-caption" style={{ color: palette.textTertiary }}>
        Fields: recovery, sleep (hours), hrv (ms), rhr (bpm), strain, steps, calories, synced_at.
      </div>
      {error && <div className="t-footnote" role="alert" style={{ color: palette.listening }}>{error}</div>}
    </Section>
  );
};
