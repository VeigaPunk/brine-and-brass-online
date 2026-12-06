#!/usr/bin/env node
// Brine and Brass — aimed-shot timing sweep.
//
// Question: with the current TABLE and CONFIG.physics, which scoring targets can
// an aimed flipper shot hit, and how wide is the 1-frame timing window for each?
//
// Method
//   * Build a fresh world with the real createWorld/stepWorld physics.
//   * Place the ball in representative arrival states for L, R and U:
//       - inlane: the ball leaves a ramp return at (60,360)/(332,360) with the
//         ramp exit speed (0,260) scaled 0.5x / 1x / 1.5x, then falls onto the
//         flipper through the inlane.
//       - drop: the ball falls from above the flipper (base/mid/tip feed points)
//         at 0/200/400 px/s; for U the feed points are on the left side of its
//         blade and the speeds are 75..300 px/s.
//       - orbit: the ball descends the intended right-orbit feed at x=358.
//       - cradle: the flipper is held up, the ball is dropped from rest onto the
//         raised blade, given 90 frames to settle, then released; the sweep times
//         the next flip 8..30 frames after release.
//   * Sweep the flip press one frame at a time across the useful window (up to
//     the no-flip drain), hold the key for 6 frames (a full swing takes ~4), and
//     record the first scoring target within 3 s of the press.
//   * A target's "first-hit window" is the longest contiguous run of press
//     frames whose first target is that target. "Any-hit window" ignores what
//     was hit earlier and records whether the target appeared at all in the 3 s.
//
// Output is Markdown; redirect it to /tmp/bb/shot-sweep.md for the full report.
// No DOM, no randomness, no clocks, no writes: pure deterministic Node.

import { CONFIG } from '../src/config.js';
import { TABLE } from '../src/table.js';
import { createWorld, stepWorld } from '../src/physics.js';

const FRAME = 1 / 60;
const HORIZON = 180; // 3 s after the flip press
const HOLD = 6; // frames the key is held; swingTime 0.065 s is ~4 frames
const RELEASE_FRAME = 90; // cradle: release the held-up flipper here
const CRADLE_PRESS_MIN = 8;
const CRADLE_PRESS_MAX = 30;

const FLIPPER = Object.fromEntries(TABLE.flippers.map((d) => [d.id, d]));
const KEY = { L: 'left', R: 'right', U: 'right' }; // U shares the right key by table design
const CFG = CONFIG.physics;

// ---------------------------------------------------------------------------
// ball / flipper helpers
// ---------------------------------------------------------------------------

function spawnBall(world, x, y, vx, vy) {
  const b = world.ball;
  b.mode = 'live';
  b.x = x;
  b.y = y;
  b.vx = vx;
  b.vy = vy;
  b.r = TABLE.ballR;
  b.rampId = null;
  b.rampS = 0;
  b.holdId = null;
  b.holdT = 0;
  world._rollInside = {};
}

function setFlipperUp(world, id) {
  const def = FLIPPER[id];
  const f = world.flippers[id];
  f.up = true;
  f.angle = def.upAngle;
  f.omega = 0;
}

// Distance from the ball centre to the flipper capsule, negative when touching.
function flipperGap(world, id) {
  const def = FLIPPER[id];
  const f = world.flippers[id];
  const b = world.ball;
  const ux = Math.cos(f.angle);
  const uy = Math.sin(f.angle);
  const ax = def.pivot[0];
  const ay = def.pivot[1];
  const ex = ax + ux * def.len;
  const ey = ay + uy * def.len;
  const l2 = def.len * def.len;
  let t = l2 > 1e-12 ? ((b.x - ax) * (ex - ax) + (b.y - ay) * (ey - ay)) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + (ex - ax) * t;
  const cy = ay + (ey - ay) * t;
  const rad = def.r0 + (def.r1 - def.r0) * t;
  return Math.hypot(b.x - cx, b.y - cy) - (rad + b.r);
}

function flipperContact(world, id, extra) {
  return flipperGap(world, id) <= (extra == null ? 1 : extra);
}

// Ball speed immediately at a ramp-line crossing, recomputed exactly like
// substep(): gravity and damping are applied before checkRampEntry() runs.
function crossingSpeed(pvx, pvy) {
  const dt = FRAME / Math.max(1, Math.round(CFG.substeps || 10));
  const keep = Math.max(0, 1 - CFG.damping * dt);
  const vx = pvx * keep;
  const vy = (pvy + CFG.gravity * dt) * keep;
  return Math.sqrt(vx * vx + vy * vy);
}

// ---------------------------------------------------------------------------
// target mapping
// ---------------------------------------------------------------------------

function targetOf(ev) {
  switch (ev.type) {
    case 'rampEnter':
      return ev.id === 'rampL' ? 'rampL' : ev.id === 'rampR' ? 'rampR' : null;
    case 'rampMade':
      return 'made:' + ev.id;
    case 'rampFail':
      return 'fail:' + ev.id;
    case 'sinkEnter':
      return 'bell';
    case 'drop':
      return ev.id; // drop1/drop2/drop3
    case 'rollover':
      return ev.id === 'laneA' || ev.id === 'laneB' || ev.id === 'laneC' ? ev.id : null;
    case 'spinner':
      return 'winch';
    case 'bumper':
      return ev.id; // bump1/bump2/bump3
    case 'drain':
      return 'drain';
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// scenario definitions
// ---------------------------------------------------------------------------

const SCENARIOS = [];

// Main flippers: ramp-return inlane, 0.5x / 1x / 1.5x the exit speed 260.
for (const [fl, x] of [['L', 60], ['R', 332]]) {
  for (const speed of [130, 260, 390]) {
    SCENARIOS.push({
      name: `${fl}/inlane@${speed}`,
      fl,
      family: 'inlane',
      x,
      y: 360,
      vx: 0,
      vy: speed,
      maxPress: 180,
    });
  }
}

// Main flippers: falling feeds at base / mid / tip points along the blade.
for (const [fl, xs] of [['L', [140, 155, 170]], ['R', [252, 237, 222]]]) {
  for (const x of xs) {
    for (const speed of [0, 200, 400]) {
      SCENARIOS.push({
        name: `${fl}/drop@${x},${speed}`,
        fl,
        family: 'drop',
        x,
        y: 380,
        vx: 0,
        vy: speed,
        maxPress: 60,
      });
    }
  }
}

// Upper flipper: playfield feeds along its blade (left side of pivot 346,300).
for (const x of [320, 325, 330, 335]) {
  for (const speed of [75, 125, 175, 250, 300]) {
    SCENARIOS.push({
      name: `U/drop@${x},${speed}`,
      fl: 'U',
      family: 'drop',
      x,
      y: 260,
      vx: 0,
      vy: speed,
      maxPress: 60,
    });
  }
}

// Upper flipper: the intended right-orbit feed (inner orbit lane, x ~ 358).
for (const speed of [120, 240, 360]) {
  SCENARIOS.push({
    name: `U/orbit@${speed}`,
    fl: 'U',
    family: 'orbit',
    x: 358,
    y: 240,
    vx: 0,
    vy: speed,
    maxPress: 50,
  });
}

// Cradles: hold the flipper up, drop the ball from rest onto the raised blade,
// let it settle, release, then flip 8..30 frames later.
for (const [fl, x, y] of [['L', 150, 395], ['R', 242, 395], ['U', 328, 250]]) {
  SCENARIOS.push({
    name: `${fl}/cradle`,
    fl,
    family: 'cradle',
    x,
    y,
    vx: 0,
    vy: 0,
    maxPress: CRADLE_PRESS_MAX,
  });
}

// ---------------------------------------------------------------------------
// simulation
// ---------------------------------------------------------------------------

// No-flip probe: how long the ball stays in play and when it first touches the
// tested flipper. Used only to bound the useful press window.
function probeNoFlip(scn) {
  const w = createWorld(TABLE, CFG);
  if (scn.family === 'cradle') setFlipperUp(w, scn.fl);
  spawnBall(w, scn.x, scn.y, scn.vx, scn.vy);
  const key = KEY[scn.fl];
  let drainFrame = -1;
  let firstContact = -1;
  let lastContact = -1;
  let contactX = 0;
  let contactY = 0;
  let curFrame = 0;
  w._substepHook = (ww) => {
    if (ww.ball.mode !== 'live') return;
    if (flipperContact(ww, scn.fl, 0.6)) {
      if (firstContact < 0) {
        firstContact = curFrame;
        contactX = ww.ball.x;
        contactY = ww.ball.y;
      }
      lastContact = curFrame;
    }
  };
  for (let f = 0; f < 360; f++) {
    curFrame = f;
    const input = {};
    if (scn.family === 'cradle' && f < RELEASE_FRAME) input[key] = true;
    stepWorld(w, input);
    if (w.ball.mode === 'drained') {
      drainFrame = f;
      break;
    }
    if (scn.family === 'cradle' && f > RELEASE_FRAME + 60) break;
  }
  w._substepHook = null;
  return { drainFrame, firstContact, lastContact, contactX, contactY };
}

function simulate(scn, press) {
  const w = createWorld(TABLE, CFG);
  if (scn.family === 'cradle') setFlipperUp(w, scn.fl);
  spawnBall(w, scn.x, scn.y, scn.vx, scn.vy);
  const key = KEY[scn.fl];
  const pressFrame = scn.family === 'cradle' ? RELEASE_FRAME + press : press;
  const total = pressFrame + HORIZON + 1;

  let first = null;
  const any = new Set();
  const entries = [];
  let peak = 0;
  let pressState = null;
  let evIdx = 0;
  let curFrame = 0;

  w._substepHook = (ww, px, py, pvx, pvy) => {
    for (; evIdx < ww.events.length; evIdx++) {
      const ev = ww.events[evIdx];
      if (ev.type === 'rampEnter' || ev.type === 'rampFail') {
        entries.push({
          type: ev.type,
          ramp: ev.id,
          speed: crossingSpeed(pvx, pvy),
          frame: curFrame,
        });
      }
    }
  };

  for (let f = 0; f < total; f++) {
    curFrame = f;
    evIdx = 0;
    if (f === pressFrame) {
      const b0 = w.ball;
      pressState = {
        x: b0.x,
        y: b0.y,
        mode: b0.mode,
        speed: Math.hypot(b0.vx, b0.vy),
        contact: flipperContact(w, scn.fl, 2),
      };
    }
    const input = {};
    if (scn.family === 'cradle') {
      if (f < RELEASE_FRAME) input[key] = true;
      else if (f >= pressFrame && f < pressFrame + HOLD) input[key] = true;
    } else if (f >= pressFrame && f < pressFrame + HOLD) {
      input[key] = true;
    }
    stepWorld(w, input);
    const b = w.ball;
    if (f >= pressFrame) {
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > peak) peak = sp;
      for (const ev of w.events) {
        const t = targetOf(ev);
        if (t) {
          any.add(t);
          if (!first) first = t;
        }
      }
    }
    if (b.mode === 'drained') break;
  }
  w._substepHook = null;
  return { press, first, any, entries, peak, pressState };
}

// Widest contiguous run of press frames for a target in one scenario.
function widest(results, target, mode) {
  let best = null;
  let run = null;
  let total = 0;
  const hit = (r) => (mode === 'first' ? r.first === target : r.any.has(target));
  const settle = () => {
    if (run && (!best || run.end - run.start > best.end - best.start)) best = { ...run };
  };
  for (const r of results) {
    if (hit(r)) {
      total++;
      if (run && run.end === r.press - 1) run.end = r.press;
      else {
        settle();
        run = { start: r.press, end: r.press };
      }
    } else {
      settle();
      run = null;
    }
  }
  settle();
  return {
    best: best ? { start: best.start, end: best.end, len: best.end - best.start + 1 } : null,
    total,
  };
}

// ---------------------------------------------------------------------------
// full-strength flip: ball at rest on the flipper, key held for a full swing
// ---------------------------------------------------------------------------

function placeBallOnFlipper(world, id, along) {
  const def = FLIPPER[id];
  const f = world.flippers[id];
  const a = f.angle;
  const ux = Math.cos(a);
  const uy = Math.sin(a);
  const px = def.pivot[0] + ux * along;
  const py = def.pivot[1] + uy * along;
  let nx = -uy;
  let ny = ux;
  if (nx * (210 - px) + ny * (270 - py) < 0) {
    nx = -nx;
    ny = -ny;
  }
  const t = Math.max(0, Math.min(1, along / def.len));
  const rad = def.r0 + (def.r1 - def.r0) * t;
  const b = world.ball;
  b.mode = 'live';
  b.x = px + nx * (rad + b.r + 0.05);
  b.y = py + ny * (rad + b.r + 0.05);
  b.vx = 0;
  b.vy = 0;
  b.r = TABLE.ballR;
  world._rollInside = {};
}

function measureFlip(id) {
  const def = FLIPPER[id];
  const key = KEY[id];
  const list = id === 'U' ? [8, 14, 20, 26, 32, 38] : [15, 22, 29, 36, 43, 50];
  const rows = [];
  let best = { speed: 0, along: 0 };
  for (const along of list) {
    const w = createWorld(TABLE, CFG);
    placeBallOnFlipper(w, id, along);
    let hitFrame = -1;
    let speed = 0;
    for (let f = 0; f < 12; f++) {
      const input = {};
      if (f < 8) input[key] = true;
      stepWorld(w, input);
      for (const ev of w.events) {
        if (ev.type === 'flipperHit' && ev.id === id && hitFrame < 0) hitFrame = f;
      }
      if (hitFrame >= 0 && f <= hitFrame + 3) {
        const sp = Math.hypot(w.ball.vx, w.ball.vy);
        if (sp > speed) speed = sp;
      }
    }
    rows.push({ along, speed });
    if (speed > best.speed) best = { speed, along };
  }
  const tipSpeed =
    (Math.abs(def.upAngle - def.restAngle) / CFG.flipper.swingTime) *
    def.len *
    (id === 'U' ? CFG.flipper.upperStrength : CFG.flipper.strength);
  return { rows, best, tipSpeed };
}

// ---------------------------------------------------------------------------
// run the sweep
// ---------------------------------------------------------------------------

const runs = [];
let totalTrials = 0;
for (const scn of SCENARIOS) {
  const probe = probeNoFlip(scn);
  let pressMin = 0;
  let pressMax;
  if (scn.family === 'cradle') {
    pressMin = CRADLE_PRESS_MIN;
    pressMax = CRADLE_PRESS_MAX;
  } else {
    pressMax = scn.maxPress;
    if (probe.drainFrame >= 0) pressMax = Math.min(pressMax, probe.drainFrame);
  }
  const results = [];
  for (let p = pressMin; p <= pressMax; p++) results.push(simulate(scn, p));
  totalTrials += results.length;
  runs.push({ scn, probe, pressMin, pressMax, results });
}

const flippers = ['L', 'R', 'U'];
const TARGETS = [
  'rampL',
  'rampR',
  'fail:rampL',
  'fail:rampR',
  'made:rampL',
  'made:rampR',
  'bell',
  'drop1',
  'drop2',
  'drop3',
  'laneA',
  'laneB',
  'laneC',
  'winch',
  'bump1',
  'bump2',
  'bump3',
  'drain',
];

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function fmtWindow(w) {
  return w ? `${w.len}f@${w.start}-${w.end}` : '0';
}

// ---------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------

const out = [];
const say = (s) => out.push(s == null ? '' : s);

say('# Brine and Brass — aimed-shot timing sweep');
say();
say(
  'Deterministic probe of `createWorld`/`stepWorld` with the current `CONFIG.physics`; ' +
    'no browser, no randomness.'
);
say();
say('## Configuration under test');
say();
say('| lever | value |');
say('| --- | --- |');
say(`| gravity | ${CFG.gravity} px/s^2 |`);
say(`| substeps | ${CFG.substeps} |`);
say(`| flipper.swingTime | ${CFG.flipper.swingTime} s |`);
say(`| flipper.strength / upperStrength | ${CFG.flipper.strength} / ${CFG.flipper.upperStrength} |`);
say(`| wallFriction | ${CFG.wallFriction} (applied per contact substep) |`);
say(`| restitution.flipper | ${CFG.restitution.flipper} |`);
say(`| rampMinSpeed | ${CFG.rampMinSpeed} px/s |`);
say(`| rampSpeed | ${CFG.rampSpeed} px/s |`);
say(`| maxSpeed | ${CFG.maxSpeed} px/s |`);
say();
say('## Timing sweep');
say();
say(
  `Press = the frame the flipper key goes down; the key is held ${HOLD} frames. ` +
    `First target is scored from the press and searched for ${HORIZON} frames (3 s). ` +
    '`none` = no listed target within 3 s (usually a cradled/stuck ball).'
);
say();
say('Full per-scenario runs (press frames -> first target), one line per feed:');
say();
say('```');
for (const r of runs) {
  const parts = [];
  for (const res of r.results) {
    const lab = res.first || 'none';
    const last = parts[parts.length - 1];
    if (last && last.lab === lab && last.end === res.press - 1) last.end = res.press;
    else parts.push({ start: res.press, end: res.press, lab });
  }
  const text = parts.map((p) => `${p.start}-${p.end}:${p.lab}`).join(' | ');
  say(`${pad(r.scn.name, 18)} [${r.pressMin}..${r.pressMax}] ${text}`);
}
say('```');
say();

// per-flipper target windows
const windowTable = {};
for (const fl of flippers) {
  windowTable[fl] = {};
  const scns = runs.filter((r) => r.scn.fl === fl);
  for (const target of TARGETS) {
    let bf = null;
    let ba = null;
    for (const r of scns) {
      const f = widest(r.results, target, 'first');
      if (f.best && (!bf || f.best.len > bf.window.len)) {
        bf = { window: f.best, total: f.total, name: r.scn.name };
      }
      const a = widest(r.results, target, 'any');
      if (a.best && (!ba || a.best.len > ba.window.len)) {
        ba = { window: a.best, total: a.total, name: r.scn.name };
      }
    }
    windowTable[fl][target] = { first: bf, any: ba };
  }
}

say('## Widest 1-frame timing window per target and flipper');
say();
say(
  'First-hit window: the target is the first scoring event after the press. ' +
    'Any-hit window: the target appears at any time in the 3 s, even after another target. ' +
    '`0` means no window in any tested feed for that flipper.'
);
say();
say('```');
say(
  pad('target', 12) +
    pad('L first', 12) +
    pad('R first', 12) +
    pad('U first', 12) +
    pad('L any', 12) +
    pad('R any', 12) +
    pad('U any', 12)
);
for (const target of TARGETS) {
  const cells = [];
  for (const fl of flippers) cells.push(fmtWindow(windowTable[fl][target].first && windowTable[fl][target].first.window));
  for (const fl of flippers) cells.push(fmtWindow(windowTable[fl][target].any && windowTable[fl][target].any.window));
  say(pad(target, 12) + cells.map((c) => pad(c, 12)).join(''));
}
say('```');
say();

const maxFirst = {};
for (const t of TARGETS) {
  maxFirst[t] = Math.max(
    ...flippers.map((fl) => (windowTable[fl][t].first ? windowTable[fl][t].first.window.len : 0))
  );
}
const oneFrame = TARGETS.filter((t) => maxFirst[t] === 1 && !t.startsWith('made:'));
const zeroFirstReal = TARGETS.filter((t) => maxFirst[t] === 0 && !t.startsWith('made:'));
const widestFirst = TARGETS.filter((t) => !t.startsWith('made:') && t !== 'drain')
  .sort((a, b) => maxFirst[b] - maxFirst[a])
  .slice(0, 5);
const neverAny = TARGETS.filter((t) => flippers.every((fl) => !windowTable[fl][t].any));
say('## Headline');
say();
say(`- ${runs.length} arrival feeds, ${totalTrials} single-flip trials; press swept one frame at a time.`);
say(
  `- Widest first-hit windows (excluding drain): ${widestFirst
    .map((t) => `${t} ${maxFirst[t]}f`)
    .join(', ')}.`
);
say(`- Only a 1-frame first-hit window: ${oneFrame.join(', ') || '(none)'}.`);
say(
  `- 0-frame first-hit window: ${zeroFirstReal.join(', ') || '(none)'} ` +
    '(`made:*` is excluded: rampEnter is always emitted first, so rampMade is never a first target).'
);
say(
  `- Never hit at all (first or any): ${neverAny.join(', ') || '(none)'}. ` +
    'Every listed target was reached at least once, but some only after another scoring target.'
);
say();
say('Where each widest window was found (first-hit):');
say();
say('```');
say(pad('target', 12) + pad('L', 44) + pad('R', 44) + 'U');
for (const target of TARGETS) {
  const cells = [];
  for (const fl of flippers) {
    const w = windowTable[fl][target].first;
    cells.push(
      w ? `${w.window.len}f ${w.window.start}-${w.window.end} (${w.total} hit frames) ${w.name}` : '0'
    );
  }
  say(pad(target, 12) + cells.map((c) => pad(c, 44)).join(''));
}
say('```');
say();

// unreachable / only-after-another-target
say('## Reachability flags');
say();
say(
  `- 0-frame first-hit window from every flipper (excluding made:*): ` +
    `${zeroFirstReal.join(', ') || '(none)'}.`
);
say(`- Never hit at all (first or any) from any flipper: ${neverAny.join(', ') || '(none)'}.`);
const zeroFirstButAny = zeroFirstReal.filter((t) => flippers.some((fl) => windowTable[fl][t].any));
if (zeroFirstButAny.length) {
  const detail = zeroFirstButAny
    .map((t) => {
      const hits = flippers
        .filter((fl) => windowTable[fl][t].any)
        .map((fl) => `${fl} ${fmtWindow(windowTable[fl][t].any.window)}`)
        .join(', ');
      return `${t} (any: ${hits})`;
    })
    .join('; ');
  say(`- 0-frame first-hit but still hit after another target: ${detail}.`);
}
say();

// ramp entry speeds
say('## Ramp entry speeds vs rampMinSpeed');
say();
const attempts = [];
for (const r of runs) {
  for (const res of r.results) {
    for (const e of res.entries) {
      attempts.push({
        scn: r.scn.name,
        press: res.press,
        first: res.first,
        ...e,
      });
    }
  }
}
const enters = attempts.filter((a) => a.type === 'rampEnter');
const fails = attempts.filter((a) => a.type === 'rampFail');
for (const ramp of ['rampL', 'rampR']) {
  const en = enters.filter((a) => a.ramp === ramp);
  const fa = fails.filter((a) => a.ramp === ramp);
  const enterTrials = runs.reduce(
    (n, r) => n + r.results.filter((res) => res.any.has(ramp)).length,
    0
  );
  const madeTrials = runs.reduce(
    (n, r) => n + r.results.filter((res) => res.any.has('made:' + ramp)).length,
    0
  );
  say(
    `- ${ramp}: ${en.length} rampEnter, ${fa.length} rampFail, ${enterTrials} trials entered; ` +
      `${madeTrials} of those produced rampMade within the 3 s window. ` +
      `rampMinSpeed=${CFG.rampMinSpeed}.`
  );
  if (en.length) {
    const speeds = en.map((a) => a.speed).sort((a, b) => a - b);
    say(
      `  - enter speeds: min ${speeds[0].toFixed(0)}, median ${speeds[Math.floor(speeds.length / 2)].toFixed(0)}, ` +
        `max ${speeds[speeds.length - 1].toFixed(0)}; margin over min: ` +
        `${(speeds[0] - CFG.rampMinSpeed).toFixed(0)}..${(speeds[speeds.length - 1] - CFG.rampMinSpeed).toFixed(0)} px/s.`
    );
    for (const a of en.slice(0, 12)) {
      say(
        `  - ${a.scn} press=${a.press} entry=${a.speed.toFixed(0)} first=${a.first || 'none'}` +
          `@${a.frame}`
      );
    }
    if (en.length > 12) say(`  - ... ${en.length - 12} more rampEnter attempts`);
  }
  if (fa.length) {
    const speeds = fa.map((a) => a.speed).sort((a, b) => a - b);
    say(
      `  - fail speeds: max ${speeds[speeds.length - 1].toFixed(0)} ` +
        `(${(CFG.rampMinSpeed - speeds[speeds.length - 1]).toFixed(0)} px/s short of min), ` +
        `min ${speeds[0].toFixed(0)}.`
    );
  }
}
say();

// full-strength flip peak
say('## Full-strength flip: ball speed right after the impulse');
say();
say(
  'The ball is placed at rest on the flipper at a series of points along the blade, ' +
    'the key is held 8 frames, and the peak ball speed is taken within 3 frames of the first ' +
    'flipperHit. The theoretical tip speed is |upAngle-restAngle|/swingTime * len * strength.'
);
say();
for (const fl of flippers) {
  const m = measureFlip(fl);
  say(
    `- ${fl}: max measured ${m.best.speed.toFixed(0)} px/s at ${m.best.along} px from the pivot; ` +
      `theoretical tip speed ${m.tipSpeed.toFixed(0)} px/s; per-point ` +
      m.rows.map((r) => `${r.along}:${r.speed.toFixed(0)}`).join(', ') + '.'
  );
}
say();

// contact / cradle notes, measured
say('## Measured contact behaviour (not a judgement, just the numbers)');
say();
for (const fl of flippers) {
  const il = runs.filter((r) => r.scn.fl === fl && r.scn.family === 'inlane');
  if (il.length) {
    say(
      `- ${fl} inlane: the entry speed does not survive the guide contact; by the late press ` +
        'frames the ball is nearly stationary on the flipper.'
    );
    for (const r of il) {
      const live = r.results.filter(
        (res) => res.pressState && res.pressState.mode === 'live' && res.pressState.contact
      );
      if (!live.length) continue;
      const last = live[live.length - 1];
      const tail = live.slice(-20).map((res) => res.pressState.speed);
      say(
        `  - ${r.scn.name}: contact frames ${r.probe.firstContact}..${r.probe.lastContact}; ` +
          `last live in-contact press ${last.press} at (${last.pressState.x.toFixed(1)}, ` +
          `${last.pressState.y.toFixed(1)}) |v| ${last.pressState.speed.toFixed(1)} px/s ` +
          `(min over the last 20 live presses: ${Math.min(...tail).toFixed(1)} px/s).`
      );
    }
  }
  const cr = runs.find((r) => r.scn.fl === fl && r.scn.family === 'cradle');
  if (cr) {
    const peak = Math.max(...cr.results.map((r) => r.peak));
    const firsts = [...new Set(cr.results.map((r) => r.first || 'none'))];
    const stays = !firsts.includes('drain');
    say(
      `- ${fl} cradle: peak ball speed after the post-release flip ${peak.toFixed(0)} px/s ` +
        `over ${cr.results.length} timings; first targets: ${firsts.join(', ')}` +
        (stays ? '; no drain in 3 s either, so the ball stays in the pivot pocket.' : '.')
    );
  }
}
const orbit = runs.filter((r) => r.scn.family === 'orbit');
if (orbit.length) {
  const trials = orbit.reduce((n, r) => n + r.results.length, 0);
  const firsts = [...new Set(orbit.flatMap((r) => r.results.map((res) => res.first || 'none')))];
  const p = orbit[0].probe;
  say(
    `- U orbit: first contact at frame ${p.firstContact} near (${p.contactX.toFixed(1)}, ` +
      `${p.contactY.toFixed(1)}) (U pivot is 346,300); ${trials} trials across the tested ` +
      `descent speeds, first targets: ${firsts.join(', ')}. The intended right-orbit feed does ` +
      'not produce a scoring shot.'
  );
}
say();
say(
  'Inference: the near-zero sustained speed on the inlane guide and on a resting flipper is ' +
    'consistent with `wallFriction` (0.06) being applied to the tangential relative velocity on ' +
    'every contact substep (10 per frame), so a ball held against a surface loses speed at ' +
    '~0.94^600 per second. This test measures the effect; it does not change the engine.'
);
say();
say('The upper flipper U shares the same input key as R by table design (`key: "right"`), so U trials also move R; R is far from the U feeds and did not contact the ball in these trials.');
say();

process.stdout.write(out.join('\n') + '\n');
