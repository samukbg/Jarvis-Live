// Biometrics: the Command screen's health panel (recovery, sleep, HRV, resting heart rate,
// strain, steps). Two ways in:
//  - the phone app syncs Apple Health (iPhone + Apple Watch) or Health Connect (Android + Wear
//    OS) on its own: POST /api/health/sync;
//  - a health_export.json in the data dir, as before (an Apple Shortcut, or Settings → Import).
// Both end in the same file, so the latest sync wins whichever way it came.
import fs from 'node:fs';
import path from 'node:path';

export const HEALTH_FILE_NAME = 'health_export.json';
const SOURCES = ['Apple Health', 'Health Connect', 'File'];

const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pick = (o, ...keys) => keys.map((k) => num(o?.[k])).find((v) => Number.isFinite(v));
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Recovery 0-100 from last night's HRV and resting heart rate against the 30-day baselines, and
 * the hours slept (8 h = full marks). Missing parts are left out and the rest re-weighted.
 */
export function estimateRecovery({ hrv, rhr, sleep, hrvBaseline, rhrBaseline }) {
  const parts = [];
  if (hrv > 0 && hrvBaseline > 0) parts.push([0.5, clamp(((hrv / hrvBaseline) - 0.7) / 0.6, 0, 1)]);
  if (rhr > 0 && rhrBaseline > 0) parts.push([0.25, clamp(((rhrBaseline / rhr) - 0.85) / 0.3, 0, 1)]);
  if (sleep > 0) parts.push([0.25, clamp(sleep / 8, 0, 1)]);
  if (!parts.length || (parts.length === 1 && sleep > 0)) return undefined; // sleep alone isn't recovery
  const w = parts.reduce((s, [wt]) => s + wt, 0);
  return Math.round((parts.reduce((s, [wt, v]) => s + wt * v, 0) / w) * 100);
}

/** Day strain 0-21 from active energy (kcal): 300 ≈ 5, 800 ≈ 10, 1500 ≈ 15. */
export const estimateStrain = (activeKcal) => (activeKcal > 0 ? round(21 * (1 - Math.exp(-activeKcal / 1200)), 1) : undefined);

/**
 * A sync or an export → the panel's data. Takes the flat export ({ recovery, sleep, hrv, rhr,
 * strain, steps, calories, synced_at }), common aliases, or { metrics, source, device }.
 * Throws when nothing usable is in it.
 */
export function normalizeHealth(input, { now = new Date() } = {}) {
  const src = input && typeof input === 'object' ? (input.metrics && typeof input.metrics === 'object' ? { ...input, ...input.metrics } : input) : {};
  const hrv = pick(src, 'hrv', 'heartRateVariability', 'hrvMs');
  const rhr = pick(src, 'rhr', 'restingHeartRate', 'resting_heart_rate');
  const sleep = pick(src, 'sleep', 'sleepHours', 'sleep_hours');
  const steps = pick(src, 'steps', 'stepCount');
  const calories = pick(src, 'calories', 'activeEnergy', 'activeCalories', 'active_calories');
  const out = {
    recovery: pick(src, 'recovery'),
    sleep: Number.isFinite(sleep) && sleep >= 0 && sleep <= 24 ? round(sleep, 1) : undefined,
    hrv: Number.isFinite(hrv) && hrv > 0 && hrv < 400 ? Math.round(hrv) : undefined,
    rhr: Number.isFinite(rhr) && rhr > 20 && rhr < 220 ? Math.round(rhr) : undefined,
    strain: pick(src, 'strain'),
    steps: Number.isFinite(steps) && steps >= 0 ? Math.round(steps) : undefined,
    calories: Number.isFinite(calories) && calories >= 0 ? Math.round(calories) : undefined,
  };
  out.recovery = Number.isFinite(out.recovery) ? Math.round(clamp(out.recovery, 0, 100))
    : estimateRecovery({ ...out, hrvBaseline: pick(src, 'hrvBaseline'), rhrBaseline: pick(src, 'rhrBaseline') });
  out.strain = Number.isFinite(out.strain) ? round(clamp(out.strain, 0, 21), 1) : estimateStrain(out.calories);
  const data = Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
  if (!Object.keys(data).length) throw new Error('No health values in it (expected sleep, hrv, rhr, steps, calories…)');
  const at = Date.parse(src.synced_at ?? src.syncedAt ?? '');
  return {
    connected: true,
    ...data,
    synced_at: new Date(Number.isFinite(at) ? Math.min(at, now.getTime()) : now.getTime()).toISOString(),
    source: SOURCES.includes(src.source) ? src.source : 'File',
    ...(typeof src.device === 'string' && src.device.trim() ? { device: src.device.trim().slice(0, 60) } : {}),
  };
}

/** The health file in the data dir: read (null when absent or broken) and written atomically. */
export function createHealthStore({ dir }) {
  const file = path.join(dir, HEALTH_FILE_NAME);
  return {
    file,
    read() {
      try {
        return { ...JSON.parse(fs.readFileSync(file, 'utf8')), connected: true };
      } catch {
        return { connected: false };
      }
    },
    write(data) {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, file);
    },
  };
}

/**
 * GET /api/health/status and POST /api/health/sync (the owner and the owner's apps).
 * `broadcast(msg)` tells every app at once; a Shortcut rewriting the file is noticed too.
 */
export function registerHealthRoutes(app, { store, role, broadcast, watchMs = 30_000 }) {
  const allowed = (req) => ['owner', 'app'].includes(role(req));
  app.get('/api/health/status', (req, res) => {
    if (!allowed(req)) return res.status(403).json({ error: "Only this computer's owner can read biometrics" });
    res.json(store.read());
  });
  app.post('/api/health/sync', (req, res) => {
    if (!allowed(req)) return res.status(403).json({ error: "Only this computer's owner can sync biometrics" });
    let data;
    try {
      data = normalizeHealth(req.body);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    store.write(data);
    broadcast({ type: 'health', data });
    res.json({ ok: true, data });
  });
  if (watchMs) {
    fs.watchFile(store.file, { interval: watchMs }, (cur, prev) => {
      if (cur.mtimeMs !== prev.mtimeMs) broadcast({ type: 'health', data: store.read() });
    });
  }
}
