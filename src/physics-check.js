// Brine and Brass — physics invariant batch runner (lane P).
// Runs in Node and in the browser: no Node APIs, no DOM, no clocks except
// performance.now() for the reported wall time (Date.now is banned by contract).

import { CONFIG } from './config.js';
import { TABLE } from './table.js';
import { createWorld, stepWorld, serveBall, resetDrops, setFlippersEnabled } from './physics.js';

// Small seeded PRNG (mulberry32). Deterministic across engines.
function mulberry32(a) {
  let t = a >>> 0;
  return function rng() {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = t;
    r = Math.imul(r ^ (r >>> 15), r | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(seed, launch) {
  let h = (seed >>> 0) ^ Math.imul(launch + 1, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function pointInPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Crossing test for two segments, strict interior intersection.
function segCross(x1, y1, x2, y2, x3, y3, x4, y4) {
  const rx = x2 - x1;
  const ry = y2 - y1;
  const sx = x4 - x3;
  const sy = y4 - y3;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return false;
  const qx = x3 - x1;
  const qy = y3 - y1;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6;
}

function closestDist(px, py, ax, ay, bx, by) {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  let t = l2 > 1e-12 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - (ax + ex * t);
  const dy = py - (ay + ey * t);
  return Math.sqrt(dx * dx + dy * dy);
}

export function runLaunchBatch(opts) {
  const o = opts || {};
  const launches = Math.max(0, Math.floor(o.launches != null ? o.launches : 100));
  const seed = o.seed != null ? o.seed : 1;
  const maxFramesPerBall = o.maxFramesPerBall != null ? o.maxFramesPerBall : 3600;
  const cfg = o.cfg || CONFIG.physics;
  const table = o.table || TABLE;
  const now =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? () => performance.now()
      : () => 0;
  const t0 = now();

  const out = {
    launches,
    frames: 0,
    drains: 0,
    undetectedDrains: 0,
    duplicateDrains: 0,
    escapes: 0,
    tunnels: 0,
    flipperTunnels: 0,
    energyViolations: 0,
    speedViolations: 0,
    nonFinite: 0,
    stuck: 0,
    maxSpeed: 0,
    ms: 0,
    failures: [],
    reach: {
      top: 0,
      bump1: 0,
      bump2: 0,
      bump3: 0,
      rampL: 0,
      rampR: 0,
      bell: 0,
    },
  };

  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of table.outline) {
    if (p[0] < box.minX) box.minX = p[0];
    if (p[0] > box.maxX) box.maxX = p[0];
    if (p[1] < box.minY) box.minY = p[1];
    if (p[1] > box.maxY) box.maxY = p[1];
  }

  // The table polygon is the legal ball-centre region (built inset in table.js).
  // No hard-coded spring line: the outline itself is the authority.
  function insideOutline(x, y) {
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) return false;
    return pointInPoly(table.outline, x, y);
  }

  function failure(launch, frame, kind, detail) {
    if (out.failures.length < 20) out.failures.push({ launch, frame, kind, detail });
  }

  const reach = out.reach;

  for (let launch = 0; launch < launches; launch++) {
    const rng = mulberry32(hashSeed(seed, launch));
    const world = createWorld(table, cfg);
    serveBall(world);
    resetDrops(world, 'wreck');
    setFlippersEnabled(world, true);

    const charge = 0.2 + 0.8 * rng();
    // Deterministic sweep: even launches cover every plunge hold length
    // 1..maxHold in turn (cycling), odd launches keep the random mix. This
    // guarantees the weak-launch band (hold 1..~12) is sampled inside the
    // harness instead of only by out-of-band probes.
    const maxHold = Math.max(1, Math.ceil(cfg.plunger.chargeTime * 60));
    let holdFrames;
    if (launch % 2 === 0) {
      holdFrames = 1 + (Math.floor(launch / 2) % maxHold);
    } else {
      holdFrames = Math.max(1, Math.ceil((charge * cfg.plunger.chargeTime) / (1 / 60)) + 1);
    }

    let launched = false;
    let launchedFrames = 0;
    let drainCount = 0;
    let sawDrain = false;
    let lowTime = 0;
    let stuckFlagged = false;
    let reachTop = false;
    let prevSides = null;
    const reached = { bump1: false, bump2: false, bump3: false, rampL: false, rampR: false, bell: false };
    const worldTable = world.table;
    const parts = world._parts;
    let frame = 0;

    world._substepHook = (w, px, py, pvx, pvy) => {
      const b = w.ball;
      const finite =
        Number.isFinite(b.x) &&
        Number.isFinite(b.y) &&
        Number.isFinite(b.vx) &&
        Number.isFinite(b.vy) &&
        Number.isFinite(w.flippers.L.angle) &&
        Number.isFinite(w.flippers.R.angle) &&
        Number.isFinite(w.flippers.U.angle);
      if (!finite) {
        out.nonFinite++;
        failure(launch, frame, 'nonFinite', 'non-finite ball state');
        return;
      }

      const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (speed > out.maxSpeed) out.maxSpeed = speed;
      if (speed > cfg.maxSpeed + 1e-6) {
        out.speedViolations++;
        failure(launch, frame, 'speed', 'speed ' + speed.toFixed(1));
      }

      const active = b.mode === 'live' || b.mode === 'ramp' || b.mode === 'held' || b.mode === 'plunger';
      if (active && !insideOutline(b.x, b.y)) {
        out.escapes++;
        failure(launch, frame, 'escape', 'x=' + b.x.toFixed(1) + ' y=' + b.y.toFixed(1));
      }

      // --- tunnelling and surface proximity --------------------------------
      if (b.mode === 'live' && (px !== b.x || py !== b.y)) {
        const near = w._near;
        if (near) {
          for (let i = 0; i < near.length; i++) {
            const p = parts[near[i]];
            if (p.type === 'gate') continue; // one-way gates are pass-through by design
            if (p.type === 'drop' && w.drops[p.id]) continue;
            if (p.seg && segCross(px, py, b.x, b.y, p.ax, p.ay, p.bx, p.by)) {
              out.tunnels++;
              failure(launch, frame, 'tunnel', 'crossed ' + p.id);
            }
            let d;
            if (p.seg) d = closestDist(b.x, b.y, p.ax, p.ay, p.bx, p.by) - p.r;
            else {
              const dx = b.x - p.x;
              const dy = b.y - p.y;
              d = Math.sqrt(dx * dx + dy * dy) - p.r;
            }
            if (d < b.r - 1 - 1e-9) {
              out.tunnels++;
              failure(launch, frame, 'proximity', p.id + ' d=' + d.toFixed(2));
            }
          }
        }
        for (const def of worldTable.flippers) {
          const f = w.flippers[def.id];
          const p0x = def.pivot[0];
          const p0y = def.pivot[1];
          const ux = Math.cos(f.angle);
          const uy = Math.sin(f.angle);
          const p1x = p0x + ux * def.len;
          const p1y = p0y + uy * def.len;
          if (segCross(px, py, b.x, b.y, p0x, p0y, p1x, p1y)) {
            out.flipperTunnels++;
            failure(launch, frame, 'flipperTunnel', 'crossed flipper ' + def.id);
          }
          const d = closestDist(b.x, b.y, p0x, p0y, p1x, p1y);
          let tt = 0;
          const l2 = def.len * def.len;
          if (l2 > 1e-12) {
            tt = ((b.x - p0x) * (p1x - p0x) + (b.y - p0y) * (p1y - p0y)) / l2;
            tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
          }
          const rad = def.r0 + (def.r1 - def.r0) * tt;
          if (d - rad < b.r - 1 - 1e-9) {
            out.flipperTunnels++;
            failure(launch, frame, 'flipperProximity', def.id + ' d=' + (d - rad).toFixed(2));
          }
        }
      }

      // --- flipper-frame sweep --------------------------------------------
      // A flipper sweeping across a resting ball leaves the world-frame path
      // test blind. Track the ball's signed side of each flipper centreline in
      // the flipper's own frame (flipper extent only); a side change between
      // sub-steps is a sweep-through even if the ball barely moved.
      if (b.mode === 'live') {
        const sides = {};
        for (const def of worldTable.flippers) {
          const f = w.flippers[def.id];
          const ux = Math.cos(f.angle);
          const uy = Math.sin(f.angle);
          const qx = b.x - def.pivot[0];
          const qy = b.y - def.pivot[1];
          const tt = (qx * ux + qy * uy) / def.len;
          const side = ux * qy - uy * qx;
          const s = side > 0 ? 1 : side < 0 ? -1 : 0;
          const prev = prevSides && prevSides[def.id];
          if (s !== 0) {
            if (prev && prev.s !== 0 && prev.s !== s && tt > 0.02 && tt < 0.98 && prev.t > 0.02 && prev.t < 0.98) {
              const dp = Math.sqrt(qx * qx + qy * qy);
              if (dp <= def.len + def.r1 + b.r + 4) {
                out.flipperTunnels++;
                failure(launch, frame, 'flipperSweep', 'swept flipper ' + def.id);
              }
            }
            sides[def.id] = { s, t: tt };
          } else if (prev) {
            sides[def.id] = prev;
          }
        }
        prevSides = sides;
      } else {
        prevSides = null;
      }

      // --- energy ----------------------------------------------------------
      if (b.mode !== 'drained') {
        const g = cfg.gravity;
        const e0 = 0.5 * (pvx * pvx + pvy * pvy) + g * (worldTable.h - py);
        const e1 = 0.5 * (b.vx * b.vx + b.vy * b.vy) + g * (worldTable.h - b.y);
        const rise = e1 - e0;
        const eps = 1e-6 * Math.max(e0, 1) + 1;
        if (rise > eps && !w._kick) {
          out.energyViolations++;
          failure(
            launch,
            frame,
            'energy',
            'rise ' +
              rise.toFixed(1) +
              ' at x=' +
              b.x.toFixed(1) +
              ' y=' +
              b.y.toFixed(1) +
              ' mode=' +
              b.mode +
              ' prev=' +
              px.toFixed(1) +
              ',' +
              py.toFixed(1)
          );
        }
      }
    };

    for (; frame < maxFramesPerBall; frame++) {
      const input = { left: false, right: false, plunger: false, nudge: null };
      const b = world.ball;
      if (!launched) {
        input.plunger = frame < holdFrames;
      } else if (b.mode === 'plunger' && frame - launchedFrames > 45) {
        input.plunger = (frame - launchedFrames) % 45 < 26;
      } else if (b.mode === 'live') {
        const nearL = b.y > 452 && b.x < 210 && b.x > 70;
        const nearR = b.y > 452 && b.x >= 210 && b.x < 340;
        let l = nearL;
        let r = nearR;
        if (rng() < 0.2) l = false;
        if (rng() < 0.2) r = false;
        const tap = rng();
        if (tap < 0.02) l = true;
        else if (tap < 0.04) r = true;
        input.left = l;
        input.right = r;
        if (rng() < 0.004) {
          const n = rng();
          input.nudge = n < 0.34 ? 'left' : n < 0.67 ? 'right' : 'up';
        }
      }

      stepWorld(world, input);
      out.frames++;

      const bb = world.ball;
      if (!reachTop && bb.y < 90) reachTop = true;
      for (const ev of world.events) {
        if (ev.type === 'launch') {
          if (!launched) {
            launched = true;
            launchedFrames = frame;
          }
        } else if (ev.type === 'drain') {
          drainCount++;
          sawDrain = true;
        } else if (ev.type === 'bumper') {
          reached[ev.id] = true;
        } else if (ev.type === 'rampEnter') {
          reached[ev.id] = true;
        } else if (ev.type === 'sinkEnter') {
          reached.bell = true;
        }
      }

      if (!Number.isFinite(world.ball.x + world.ball.y + world.ball.vx + world.ball.vy)) break;

      if (world.ball.mode === 'live') {
        const sp = Math.sqrt(world.ball.vx * world.ball.vx + world.ball.vy * world.ball.vy);
        if (sp < 5) lowTime += 1 / 60;
        else lowTime = 0;
        if (lowTime > 3 && !stuckFlagged) {
          stuckFlagged = true;
          out.stuck++;
          failure(launch, frame, 'stuck', 'y=' + world.ball.y.toFixed(1) + ' x=' + world.ball.x.toFixed(1));
        }
      } else {
        lowTime = 0;
      }

      if (sawDrain) break;
    }

    world._substepHook = null;
    if (drainCount > 0) out.drains++;
    if (drainCount > 1) out.duplicateDrains++;
    if (world.ball.mode === 'drained' && !sawDrain) out.undetectedDrains++;
    if (reachTop) reach.top++;
    if (reached.bump1) reach.bump1++;
    if (reached.bump2) reach.bump2++;
    if (reached.bump3) reach.bump3++;
    if (reached.rampL) reach.rampL++;
    if (reached.rampR) reach.rampR++;
    if (reached.bell) reach.bell++;
  }

  out.ms = Math.round(now() - t0);
  return out;
}

export function batchOk(result) {
  return (
    result.escapes === 0 &&
    result.tunnels === 0 &&
    result.flipperTunnels === 0 &&
    result.energyViolations === 0 &&
    result.speedViolations === 0 &&
    result.nonFinite === 0 &&
    result.undetectedDrains === 0 &&
    result.duplicateDrains === 0
  );
}
