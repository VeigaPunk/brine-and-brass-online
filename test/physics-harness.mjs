#!/usr/bin/env node
// Brine and Brass — physics harness CLI (lane P).
// Usage: node test/physics-harness.mjs [--launches N] [--seed S]
//        node test/physics-harness.mjs --extremes
//
// --extremes runs 800 launches at the tuning-panel extreme corner and 800 at
// the opposite (every physics.* LEVERS value at its minimum). It exits non-zero
// on any invariant violation in either corner. Stuck is reported, not failed.

import { CONFIG, LEVERS } from '../src/config.js';
import { TABLE } from '../src/table.js';
import { runLaunchBatch, batchOk } from '../src/physics-check.js';

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  if (i < 0) return fallback;
  const v = Number(process.argv[i + 1]);
  return Number.isFinite(v) ? v : fallback;
}

function setPath(obj, path, value) {
  const sub = path.slice('physics.'.length).split('.');
  let o = obj;
  for (let i = 0; i < sub.length - 1; i++) o = o[sub[i]];
  o[sub[sub.length - 1]] = value;
}

function summary(name, result) {
  const ok = batchOk(result);
  console.log(
    `${name}: launches=${result.launches} drains=${result.drains} escapes=${result.escapes} ` +
      `tunnels=${result.tunnels} flipperTunnels=${result.flipperTunnels} ` +
      `energy=${result.energyViolations} speed=${result.speedViolations} ` +
      `nonFinite=${result.nonFinite} undetected=${result.undetectedDrains} ` +
      `duplicate=${result.duplicateDrains} stuck=${result.stuck} ` +
      `maxSpeed=${result.maxSpeed.toFixed(1)} ms=${result.ms} ${ok ? 'PASS' : 'FAIL'}`
  );
  return ok;
}

if (process.argv.includes('--extremes')) {
  const extremes = structuredClone(CONFIG.physics);
  extremes.gravity = 2000;
  extremes.restitution.wall = 0.9;
  extremes.restitution.rubber = 0.95;
  extremes.bumperKick = 1000;
  extremes.slingKick = 900;
  extremes.plunger.maxSpeed = 2500;
  extremes.nudge.impulse = 400;

  const floor = structuredClone(CONFIG.physics);
  for (const [path, label, min] of LEVERS) {
    if (path.startsWith('physics.')) setPath(floor, path, min);
  }

  const seed = Math.floor(arg('--seed', 6));
  const a = runLaunchBatch({ launches: 800, seed, cfg: extremes, table: TABLE });
  const b = runLaunchBatch({ launches: 800, seed, cfg: floor, table: TABLE });
  const ok = summary('extremes (max levers)', a) & summary('extremes (min levers)', b);
  console.log(`VERDICT: ${ok ? 'PASS' : 'FAIL'} (--extremes, seed ${seed}, 800 launches each)`);
  process.exit(ok ? 0 : 1);
}

const launches = Math.max(1, Math.floor(arg('--launches', 5000)));
const seed = Math.floor(arg('--seed', 1));

const result = runLaunchBatch({ launches, seed, cfg: CONFIG.physics, table: TABLE });
console.log(JSON.stringify(result, null, 2));

const share = (n) => ((n / result.launches) * 100).toFixed(1) + '%';
console.log(
  'reach: top(y<90) ' +
    share(result.reach.top) +
    ' | bump1 ' +
    share(result.reach.bump1) +
    ' bump2 ' +
    share(result.reach.bump2) +
    ' bump3 ' +
    share(result.reach.bump3) +
    ' | rampL ' +
    share(result.reach.rampL) +
    ' rampR ' +
    share(result.reach.rampR) +
    ' | bell ' +
    share(result.reach.bell)
);

const ok = batchOk(result);
console.log(
  `VERDICT: ${ok ? 'PASS' : 'FAIL'} launches=${result.launches} drains=${result.drains} ` +
    `stuck=${result.stuck} tunnels=${result.tunnels} flipperTunnels=${result.flipperTunnels} ` +
    `energy=${result.energyViolations} speed=${result.speedViolations} ms=${result.ms}`
);
process.exit(ok ? 0 : 1);
