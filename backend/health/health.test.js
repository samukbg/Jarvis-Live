import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createHealthStore, estimateRecovery, estimateStrain, normalizeHealth, registerHealthRoutes } from './health.js';

const now = new Date('2026-11-30T08:00:00Z');

test('the old export file keeps working as it is', () => {
  const d = normalizeHealth({ recovery: 84, sleep: 7.25, hrv: 61, rhr: 52, strain: 9.4, steps: 8120, calories: 540, synced_at: '2026-11-30T07:00:00Z' }, { now });
  assert.deepEqual(d, { connected: true, recovery: 84, sleep: 7.3, hrv: 61, rhr: 52, strain: 9.4, steps: 8120, calories: 540, synced_at: '2026-11-30T07:00:00.000Z', source: 'File' });
});

test('a phone sync: recovery from HRV and resting HR against the baselines, strain from active energy', () => {
  const d = normalizeHealth({ source: 'Apple Health', device: 'iPhone', metrics: { heartRateVariability: 70, restingHeartRate: 50, sleepHours: 8, hrvBaseline: 60, rhrBaseline: 55, stepCount: 4000.6, activeEnergy: 800 } }, { now });
  assert.equal(d.source, 'Apple Health');
  assert.equal(d.device, 'iPhone');
  assert.equal(d.steps, 4001);
  assert.equal(d.strain, estimateStrain(800));
  assert.equal(d.recovery, estimateRecovery({ hrv: 70, rhr: 50, sleep: 8, hrvBaseline: 60, rhrBaseline: 55 }));
  assert.ok(d.recovery > 70 && d.recovery <= 100);
  assert.equal(d.synced_at, now.toISOString());
});

test('nonsense values are dropped; nothing usable is refused', () => {
  const d = normalizeHealth({ hrv: -3, rhr: 900, sleep: 30, steps: 120 }, { now });
  assert.deepEqual(Object.keys(d).sort(), ['connected', 'source', 'steps', 'synced_at']);
  assert.throws(() => normalizeHealth({ foo: 1 }), /No health values/);
  assert.throws(() => normalizeHealth(null), /No health values/);
});

test('sleep alone gives no recovery score; a future timestamp is clamped to now', () => {
  const d = normalizeHealth({ sleep: 6, synced_at: '2030-01-01T00:00:00Z' }, { now });
  assert.equal(d.recovery, undefined);
  assert.equal(d.synced_at, now.toISOString());
});

test('POST /api/health/sync saves, broadcasts and is owner/app only', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-'));
  const store = createHealthStore({ dir });
  const sent = [];
  const app = express();
  app.use(express.json());
  let who = 'app';
  registerHealthRoutes(app, { store, role: () => who, broadcast: (m) => sent.push(m), watchMs: 0 });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const r = await fetch(`${base}/api/health/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'Health Connect', metrics: { steps: 9000, sleepHours: 7 } }) });
    assert.equal(r.status, 200);
    assert.equal(store.read().steps, 9000);
    assert.equal(store.read().source, 'Health Connect');
    assert.equal(sent[0].type, 'health');
    assert.equal((fs.statSync(store.file).mode & 0o777).toString(8), '600');
    const status = await (await fetch(`${base}/api/health/status`)).json();
    assert.equal(status.connected, true);
    assert.equal((await fetch(`${base}/api/health/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 400);
    who = 'cloud';
    assert.equal((await fetch(`${base}/api/health/status`)).status, 403);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
