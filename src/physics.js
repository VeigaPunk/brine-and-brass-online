// Brine and Brass — deterministic pinball physics (lane P).
// Pure ES module: no DOM, no Math.random, no Date.now.
// Fixed 1/60 s frame split into cfg.substeps sub-steps. Every tuning value is
// read from the live cfg object at use time.

const FRAME = 1 / 60;
const SLOP = 0; // positional correction resolves exactly to the contact surface
const GRID = 44; // broadphase cell size, px

// --- small math helpers -----------------------------------------------------

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

const CP = { x: 0, y: 0, t: 0, dx: 0, dy: 0, d2: 0 };
function closestOnSeg(px, py, ax, ay, bx, by) {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  let t = l2 > 1e-12 ? ((px - ax) * ex + (py - ay) * ey) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + ex * t;
  const cy = ay + ey * t;
  const dx = px - cx;
  const dy = py - cy;
  CP.x = cx;
  CP.y = cy;
  CP.t = t;
  CP.dx = dx;
  CP.dy = dy;
  CP.d2 = dx * dx + dy * dy;
  return CP;
}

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

// --- world construction -----------------------------------------------------

function buildParts(table) {
  const parts = [];
  for (const w of table.walls) {
    parts.push({
      id: w.id,
      type: w.kind,
      oneWay: w.oneWay || null,
      seg: true,
      ax: w.a[0],
      ay: w.a[1],
      bx: w.b[0],
      by: w.b[1],
      r: w.r,
    });
  }
  for (const p of table.posts) {
    parts.push({ id: p.id, type: 'post', seg: false, x: p.x, y: p.y, r: p.r });
  }
  for (const b of table.bumpers) {
    parts.push({ id: b.id, type: 'bumper', seg: false, x: b.x, y: b.y, r: b.r });
  }
  for (const s of table.slings) {
    const ax = s.a[0];
    const ay = s.a[1];
    const bx = s.b[0];
    const by = s.b[1];
    // Face normal points away from the table centre (into the playfield).
    let nx = -(by - ay);
    let ny = bx - ax;
    const nl = Math.sqrt(nx * nx + ny * ny) || 1;
    nx /= nl;
    ny /= nl;
    const mxp = (ax + bx) / 2;
    const myp = (ay + by) / 2;
    if (nx * (210 - mxp) + ny * (270 - myp) < 0) {
      nx = -nx;
      ny = -ny;
    }
    parts.push({ id: s.id, type: 'sling', seg: true, ax, ay, bx, by, r: s.r, nx, ny });
  }
  for (const d of table.drops) {
    parts.push({
      id: d.id,
      type: 'drop',
      bank: d.bank,
      seg: true,
      ax: d.a[0],
      ay: d.a[1],
      bx: d.b[0],
      by: d.b[1],
      r: d.r,
    });
  }
  return parts;
}

function buildGrid(table, parts) {
  const gw = Math.ceil(table.w / GRID);
  const gh = Math.ceil((table.h + 40) / GRID);
  const cells = new Array(gw * gh);
  const pad = table.ballR + 14;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    let minx;
    let maxx;
    let miny;
    let maxy;
    if (p.seg) {
      minx = Math.min(p.ax, p.bx) - p.r - pad;
      maxx = Math.max(p.ax, p.bx) + p.r + pad;
      miny = Math.min(p.ay, p.by) - p.r - pad;
      maxy = Math.max(p.ay, p.by) + p.r + pad;
    } else {
      minx = p.x - p.r - pad;
      maxx = p.x + p.r + pad;
      miny = p.y - p.r - pad;
      maxy = p.y + p.r + pad;
    }
    const x0 = clamp(Math.floor(minx / GRID), 0, gw - 1);
    const x1 = clamp(Math.floor(maxx / GRID), 0, gw - 1);
    const y0 = clamp(Math.floor(miny / GRID), 0, gh - 1);
    const y1 = clamp(Math.floor(maxy / GRID), 0, gh - 1);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const k = gy * gw + gx;
        if (!cells[k]) cells[k] = [];
        cells[k].push(i);
      }
    }
  }
  return { gw, gh, cells };
}

function cellOf(world, x, y) {
  const g = world._grid;
  const gx = clamp(Math.floor(x / GRID), 0, g.gw - 1);
  const gy = clamp(Math.floor(y / GRID), 0, g.gh - 1);
  return g.cells[gy * g.gw + gx] || null;
}

function makeRampPath(path) {
  const cum = [0];
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const dx = path[i][0] - path[i - 1][0];
    const dy = path[i][1] - path[i - 1][1];
    total += Math.sqrt(dx * dx + dy * dy);
    cum.push(total);
  }
  return { pts: path, cum, total };
}

function sampleRamp(rp, d) {
  const target = clamp(d, 0, rp.total);
  let i = 1;
  while (i < rp.cum.length - 1 && rp.cum[i] < target) i++;
  const segLen = rp.cum[i] - rp.cum[i - 1] || 1;
  const t = (target - rp.cum[i - 1]) / segLen;
  const a = rp.pts[i - 1];
  const b = rp.pts[i];
  return {
    x: a[0] + (b[0] - a[0]) * t,
    y: a[1] + (b[1] - a[1]) * t,
    tx: (b[0] - a[0]) / segLen,
    ty: (b[1] - a[1]) / segLen,
  };
}

export function createWorld(table, cfg) {
  const parts = buildParts(table);
  const world = {
    frame: 0,
    table,
    cfg,
    ball: {
      x: table.plunger.x,
      y: table.plunger.restY,
      vx: 0,
      vy: 0,
      r: table.ballR,
      mode: 'plunger',
      rampId: null,
      rampS: 0,
      holdId: null,
      holdT: 0,
    },
    flippers: { L: { angle: 0, omega: 0, up: false }, R: { angle: 0, omega: 0, up: false }, U: { angle: 0, omega: 0, up: false } },
    flippersEnabled: true,
    plunger: { charge: 0, held: false },
    drops: {},
    spinners: {},
    flash: {},
    shake: { x: 0, y: 0 },
    events: [],
  };
  for (const def of table.flippers) {
    world.flippers[def.id] = { angle: def.restAngle, omega: 0, up: false };
  }
  for (const d of table.drops) world.drops[d.id] = false;
  for (const s of table.spinners) world.spinners[s.id] = { angle: 0, rate: 0 };

  world._parts = parts;
  world._grid = buildGrid(table, parts);
  world._ramps = {};
  for (const r of table.ramps) world._ramps[r.id] = makeRampPath(r.path);
  world._nudgeCd = 0;
  world._wallEventFrame = -100;
  world._rollInside = {};
  world._sinkCd = 0;
  world._gatePass = {};
  world._partEv = {};
  world._kick = false;
  world._near = null;
  world._substepHook = null;
  return world;
}

// --- event helpers ----------------------------------------------------------

function emit(world, type, extra) {
  const b = world.ball;
  const ev = { type, x: b.x, y: b.y };
  if (extra) {
    for (const k in extra) ev[k] = extra[k];
  }
  world.events.push(ev);
}

function flash(world, id) {
  world.flash[id] = 0.12;
}

// Contact events are throttled per part like `wall` is globally: a ball
// resting on a flipper or post must not emit an event every sub-step.
function partEventOk(world, id) {
  const last = world._partEv[id];
  if (last !== undefined && world.frame - last < 3) return false;
  world._partEv[id] = world.frame;
  return true;
}

// --- collision impulse ------------------------------------------------------

// Coulomb-like tangential friction: the speed lost is proportional to the
// normal impulse (mu * jn), not a fixed fraction per sub-step. At 600 Hz a
// resting ball gets a ~2 px/s normal impulse per sub-step, so friction on it is
// negligible; a real impact with jn in the hundreds still scrubs the tangent.
function tangentialKeep(vtMag, jn, mu) {
  if (vtMag <= 1e-9 || mu <= 0) return 1;
  return Math.max(0, 1 - Math.min(vtMag, mu * Math.abs(jn)) / vtMag);
}

// Reflects the ball's velocity relative to a surface moving at (surfX,surfY).
// n points from the part to the ball. Returns the incoming normal speed, or 0
// when the ball is already separating.
function bounce(world, nx, ny, surfX, surfY, e) {
  const b = world.ball;
  const cfg = world.cfg;
  const rvx = b.vx - surfX;
  const rvy = b.vy - surfY;
  const vn = rvx * nx + rvy * ny;
  if (vn >= 0) return 0;
  const tvx = rvx - vn * nx;
  const tvy = rvy - vn * ny;
  const vt = Math.sqrt(tvx * tvx + tvy * tvy);
  // Micro-impacts are inelastic: without this a resting ball keeps bouncing on
  // a high-restitution surface and the sub-pixel positional lift can outpace
  // the restitution loss (energy invariant at tuning extremes).
  const effE = -vn < 20 ? 0 : e;
  const keep = tangentialKeep(vt, -(1 + effE) * vn, clamp(cfg.wallFriction, 0, 0.9));
  const out = -effE * vn;
  b.vx = surfX + tvx * keep + out * nx;
  b.vy = surfY + tvy * keep + out * ny;
  return -vn;
}

// Bumper variant: the outward normal speed is at least minOut.
function bounceKick(world, nx, ny, e, minOut) {
  const b = world.ball;
  const cfg = world.cfg;
  const vn = b.vx * nx + b.vy * ny;
  if (vn >= 0) return 0;
  const tvx = b.vx - vn * nx;
  const tvy = b.vy - vn * ny;
  const effE = -vn < 20 ? 0 : e;
  const out = Math.max(-effE * vn, minOut);
  const vt = Math.sqrt(tvx * tvx + tvy * tvy);
  const keep = tangentialKeep(vt, out - vn, clamp(cfg.wallFriction, 0, 0.9));
  b.vx = tvx * keep + out * nx;
  b.vy = tvy * keep + out * ny;
  return -vn;
}

function separate(world, nx, ny, pen) {
  world.ball.x += nx * pen;
  world.ball.y += ny * pen;
}

// A ball grazing a rounded capsule end can end a substep slightly inside the
// surface while already separating (no impulse follows). The positional push
// would then add potential energy with no matching kinetic loss. For that
// graze-only case the push is energy-neutral; real approaching contacts keep
// their plain correction and are handled by the impulse below.
function separateGraze(world, nx, ny, pen) {
  const b = world.ball;
  const g = world.cfg.gravity;
  const h = world.table.h;
  const e0 = 0.5 * (b.vx * b.vx + b.vy * b.vy) + g * (h - b.y);
  b.x += nx * pen;
  b.y += ny * pen;
  const sp2 = b.vx * b.vx + b.vy * b.vy;
  if (sp2 > 1e-12) {
    let ke = e0 - g * (h - b.y);
    if (ke < 0) ke = 0;
    const k = Math.sqrt((2 * ke) / sp2);
    b.vx *= k;
    b.vy *= k;
  }
}

// --- one part contact -------------------------------------------------------

function contactPart(world, p) {
  const b = world.ball;
  const cfg = world.cfg;
  if (p.type === 'drop' && world.drops[p.id]) return false;

  let cx;
  let cy;
  let rad;
  let nx;
  let ny;
  let dist;
  if (p.seg) {
    closestOnSeg(b.x, b.y, p.ax, p.ay, p.bx, p.by);
    cx = CP.x;
    cy = CP.y;
    rad = p.r;
    dist = Math.sqrt(CP.d2);
    if (dist > 1e-9) {
      nx = CP.dx / dist;
      ny = CP.dy / dist;
    } else {
      const sx = p.bx - p.ax;
      const sy = p.by - p.ay;
      const sl = Math.sqrt(sx * sx + sy * sy) || 1;
      nx = -sy / sl;
      ny = sx / sl;
      dist = 0;
    }
  } else {
    const dx = b.x - p.x;
    const dy = b.y - p.y;
    dist = Math.sqrt(dx * dx + dy * dy);
    cx = p.x;
    cy = p.y;
    rad = p.r;
    if (dist > 1e-9) {
      nx = dx / dist;
      ny = dy / dist;
    } else {
      nx = 0;
      ny = -1;
      dist = 0;
    }
  }

  const sum = b.r + rad;
  const overlapping = dist < sum;

  // One-way gate: a ball crossing along n latches "passing" for the whole time
  // it overlaps the gate, so it can never be pushed up through it at the apex
  // of a weak launch (that push added energy). A ball that never latched is
  // still blocked when it arrives against n.
  if (p.oneWay) {
    const latched = world._gatePass[p.id] === true;
    if (latched) {
      if (dist > sum + 1) {
        delete world._gatePass[p.id];
        return false;
      }
      return false;
    }
    if (!overlapping) return false;
    const along = b.vx * p.oneWay.nx + b.vy * p.oneWay.ny;
    if (along > 0) {
      world._gatePass[p.id] = true;
      return false;
    }
  } else if (!overlapping) {
    return false;
  }

  const pen = sum + SLOP - dist;
  if (pen > 0) {
    const vnBall = b.vx * nx + b.vy * ny;
    // A normal speed this small is a corner graze, not an impact: projection
    // must stay energy-neutral (the sling corner used to lift the ball).
    if (vnBall >= -1) separateGraze(world, nx, ny, pen);
    else separate(world, nx, ny, pen);
  }

  const surfX = 0;
  const surfY = 0;
  let impact;

  switch (p.type) {
    case 'bumper': {
      impact = bounceKick(world, nx, ny, cfg.restitution.rubber, cfg.bumperKick);
      if (impact > 0) {
        world._kick = true;
        emit(world, 'bumper', { id: p.id });
        flash(world, p.id);
        world.shake.x += nx * 0.8;
        world.shake.y += ny * 0.8;
      }
      return pen > 0;
    }
    case 'sling': {
      const snx = p.nx;
      const sny = p.ny;
      const vnc = b.vx * nx + b.vy * ny;
      impact = -vnc;
      if (vnc < 0) {
        const tvx = b.vx - vnc * nx;
        const tvy = b.vy - vnc * ny;
        const effE = -vnc < 20 ? 0 : cfg.restitution.rubber;
        const out = -effE * vnc;
        const vt = Math.sqrt(tvx * tvx + tvy * tvy);
        const keep = tangentialKeep(vt, -(1 + effE) * vnc, clamp(cfg.wallFriction, 0, 0.9));
        b.vx = tvx * keep + out * nx;
        b.vy = tvy * keep + out * ny;
        // The kicker only fires from the flat face, never from the rounded ends.
        const faceDot = nx * snx + ny * sny;
        if (faceDot > 0.6 && impact > cfg.slingMinSpeed) {
          b.vx += snx * cfg.slingKick;
          b.vy += sny * cfg.slingKick;
          world._kick = true;
          emit(world, 'sling', { id: p.id });
          flash(world, p.id);
          world.shake.x += snx * 1.2;
          world.shake.y += sny * 1.2;
        }
      }
      return pen > 0;
    }
    case 'drop': {
      impact = bounce(world, nx, ny, 0, 0, cfg.restitution.target);
      if (pen > 0) {
        if (!world.drops[p.id]) {
          world.drops[p.id] = true;
          emit(world, 'drop', { id: p.id, bank: p.bank });
          flash(world, p.id);
        }
      }
      return pen > 0;
    }
    case 'post': {
      impact = bounce(world, nx, ny, 0, 0, cfg.restitution.rubber);
      if (impact > 60 && partEventOk(world, p.id)) {
        emit(world, 'rubber', { id: p.id, speed: impact });
        flash(world, p.id);
      }
      return pen > 0;
    }
    case 'rubber': {
      impact = bounce(world, nx, ny, 0, 0, cfg.restitution.rubber);
      if (impact > 60 && partEventOk(world, p.id)) {
        emit(world, 'rubber', { id: p.id, speed: impact });
        flash(world, p.id);
      }
      return pen > 0;
    }
    default: {
      impact = bounce(world, nx, ny, 0, 0, cfg.restitution.wall);
      if (impact > 120 && world.frame - world._wallEventFrame >= 3) {
        world._wallEventFrame = world.frame;
        emit(world, 'wall', { speed: impact });
      }
      return pen > 0;
    }
  }
}

// --- flippers ---------------------------------------------------------------

function updateFlippers(world, input, dt) {
  const cfg = world.cfg;
  const b = world.ball;
  const fl = world.cfg.flipper;
  for (const def of world.table.flippers) {
    const f = world.flippers[def.id];
    const want = world.flippersEnabled && input[def.key] === true;
    if (want !== f.up) {
      f.up = want;
      emit(world, 'flip', { id: def.id, up: want });
    }
    const target = f.up ? def.upAngle : def.restAngle;
    const base = f.up ? fl.swingTime : fl.returnTime;
    const rate = Math.abs(def.upAngle - def.restAngle) / Math.max(1e-4, base || 1e-4);
    const diff = target - f.angle;
    const step = rate * dt;
    const move = diff > step ? step : diff < -step ? -step : diff;
    f.angle += move;
    f.omega = move / dt;
  }
}

function resolveFlippers(world) {
  const b = world.ball;
  const cfg = world.cfg;
  const fl = cfg.flipper;
  let touched = false;
  for (const def of world.table.flippers) {
    const f = world.flippers[def.id];
    const px = def.pivot[0];
    const py = def.pivot[1];
    const ux = Math.cos(f.angle);
    const uy = Math.sin(f.angle);
    const ex = px + ux * def.len;
    const ey = py + uy * def.len;
    closestOnSeg(b.x, b.y, px, py, ex, ey);
    const t = CP.t;
    const rad = def.r0 + (def.r1 - def.r0) * t;
    const sum = b.r + rad;
    if (CP.d2 >= sum * sum) continue;
    const dist = Math.sqrt(CP.d2);
    let nx;
    let ny;
    if (dist > 1e-9) {
      nx = CP.dx / dist;
      ny = CP.dy / dist;
    } else {
      nx = -uy;
      ny = ux;
    }
    const pen = sum + SLOP - dist;
    // Contact point on the flipper surface, and its surface velocity:
    // rotation * strength, plus the geometric radial speed caused by the ball
    // sliding along the taper (dr/dt = (r1-r0)/len * v_along). Without that
    // term a ball rolling toward the thick pivot would be lifted by positional
    // correction without losing the matching kinetic energy.
    const rx = CP.x - px;
    const ry = CP.y - py;
    const strength = def.id === 'U' ? fl.upperStrength : fl.strength;
    const vt = b.vx * ux + b.vy * uy;
    const taper = t > 1e-6 && t < 1 - 1e-6 ? ((def.r1 - def.r0) / def.len) * vt : 0;
    const sx = -f.omega * ry * strength + nx * taper;
    const sy = f.omega * rx * strength + ny * taper;
    if (pen > 0) {
      const relVn = (b.vx - sx) * nx + (b.vy - sy) * ny;
      // Sub-0.05 px flipper penetration is below the resolution of the
      // kinematic sweep; project it energy-neutrally so a grazing ball on a
      // resting flipper cannot be lifted by the correction.
      if (relVn >= -1 || pen < 0.05) separateGraze(world, nx, ny, pen);
      else separate(world, nx, ny, pen);
      touched = true;
    }
    const impact = bounce(world, nx, ny, sx, sy, cfg.restitution.flipper);
    if (pen > 0 && Math.abs(f.omega) > 0.05) world._kick = true;
    if (impact > 60 && partEventOk(world, def.id)) {
      emit(world, 'flipperHit', { id: def.id, speed: impact });
      flash(world, def.id);
    }
  }
  return touched;
}

// --- static + dynamic contact pass -----------------------------------------

function resolveContacts(world) {
  const b = world.ball;
  for (let iter = 0; iter < 6; iter++) {
    let touched = false;
    const cell = cellOf(world, b.x, b.y);
    if (cell) {
      for (let i = 0; i < cell.length; i++) {
        if (contactPart(world, world._parts[cell[i]])) touched = true;
      }
    }
    // Flippers resolve last in every pass so the final state can never leave
    // the ball inside a flipper, even in a tight wedge.
    if (resolveFlippers(world)) touched = true;
    if (!touched) break;
  }
  resolveFlippers(world);
  world._near = cellOf(world, b.x, b.y);
}

// --- spinners ---------------------------------------------------------------

function updateSpinner(world, dt) {
  const cfg = world.cfg;
  for (const s of world.table.spinners) {
    const sp = world.spinners[s.id];
    if (!sp) continue;
    if (sp.rate > 0) {
      sp.angle += sp.rate * dt;
      sp.rate *= Math.exp(-1.15 * dt);
      if (sp.rate < 0.05) sp.rate = 0;
      while (sp.angle >= Math.PI * 2) {
        sp.angle -= Math.PI * 2;
        emit(world, 'spinner', { id: s.id });
      }
    }
  }
}

function spinCross(world, x0, y0, x1, y1) {
  const cfg = world.cfg;
  for (const s of world.table.spinners) {
    const ax = s.a[0];
    const ay = s.a[1];
    const bx = s.b[0];
    const by = s.b[1];
    if (!segCross(x0, y0, x1, y1, ax, ay, bx, by)) continue;
    const dx = bx - ax;
    const dy = by - ay;
    const l = Math.sqrt(dx * dx + dy * dy) || 1;
    const nx = -dy / l;
    const ny = dx / l;
    const vn = Math.abs(world.ball.vx * nx + world.ball.vy * ny);
    const sp = world.spinners[s.id];
    sp.rate += (vn / Math.max(1, cfg.spinnerPxPerSpin)) * Math.PI * 2;
  }
}

// --- ramps, sink, rollovers, drain -----------------------------------------

function checkRampEntry(world, px, py, pvx, pvy) {
  const b = world.ball;
  if (b.vy >= 0) return false;
  for (const r of world.table.ramps) {
    const ax = r.entry.a[0];
    const ay = r.entry.a[1];
    const bx = r.entry.b[0];
    const by = r.entry.b[1];
    const y = ay;
    if (py === b.y) continue;
    if (!(py >= y && b.y < y)) continue;
    const t = (y - py) / (b.y - py);
    const xc = px + (b.x - px) * t;
    if (xc < Math.min(ax, bx) || xc > Math.max(ax, bx)) continue;
    const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    if (speed >= world.cfg.rampMinSpeed) {
      b.mode = 'ramp';
      b.rampId = r.id;
      b.rampS = 0;
      world._gatePass = {};
      const rp = world._ramps[r.id];
      b.x = rp.pts[0][0];
      b.y = rp.pts[0][1];
      b.vx = 0;
      b.vy = 0;
      emit(world, 'rampEnter', { id: r.id });
      world._kick = true;
      return true;
    }
    emit(world, 'rampFail', { id: r.id });
    // Turn the ball back down with a passive reflection (never adds energy).
    b.vy = -b.vy * world.cfg.restitution.wall;
    b.vx *= 1 - clamp(world.cfg.wallFriction, 0, 0.9);
    return false;
  }
  return false;
}

function rideRamp(world, dt) {
  const b = world.ball;
  const cfg = world.cfg;
  const rp = world._ramps[b.rampId];
  const r = world.table.ramps.find((x) => x.id === b.rampId);
  if (!rp || !r) {
    b.mode = 'live';
    return;
  }
  world._kick = true;
  b.rampS += (cfg.rampSpeed * dt) / Math.max(1, rp.total);
  if (b.rampS >= 1) {
    b.rampS = 1;
    const end = rp.pts[rp.pts.length - 1];
    b.x = end[0];
    b.y = end[1];
    b.vx = r.exitVel[0];
    b.vy = r.exitVel[1];
    b.mode = 'live';
    b.rampId = null;
    emit(world, 'rampMade', { id: r.id });
    return;
  }
  const p = sampleRamp(rp, b.rampS * rp.total);
  b.x = p.x;
  b.y = p.y;
  b.vx = p.tx * cfg.rampSpeed;
  b.vy = p.ty * cfg.rampSpeed;
}

function checkSink(world) {
  const b = world.ball;
  if (world._sinkCd > 0) return;
  for (const s of world.table.sinks) {
    const dx = b.x - s.x;
    const dy = b.y - s.y;
    if (dx * dx + dy * dy < s.r * s.r) {
      b.mode = 'held';
      b.holdId = s.id;
      world._gatePass = {};
      b.holdT = world.cfg.sinkHoldSec;
      b.x = s.x;
      b.y = s.y;
      b.vx = 0;
      b.vy = 0;
      world._kick = true; // ball is captured by the mechanism
      emit(world, 'sinkEnter', { id: s.id });
      return;
    }
  }
}

function ejectHeld(world) {
  const b = world.ball;
  const sink = world.table.sinks.find((s) => s.id === b.holdId);
  if (!sink) {
    b.mode = 'live';
    b.holdId = null;
    return;
  }
  const d = sink.ejectDir;
  const l = Math.sqrt(d[0] * d[0] + d[1] * d[1]) || 1;
  b.mode = 'live';
  b.vx = (d[0] / l) * world.cfg.sinkEjectSpeed;
  b.vy = (d[1] / l) * world.cfg.sinkEjectSpeed;
  b.holdId = null;
  b.holdT = 0;
  world._sinkCd = 0.6;
  world._kick = true;
  emit(world, 'sinkEject', { id: sink.id });
}

function checkRollovers(world) {
  const b = world.ball;
  for (const r of world.table.rollovers) {
    const dx = b.x - r.x;
    const dy = b.y - r.y;
    const inside = dx * dx + dy * dy < r.r * r.r;
    const was = world._rollInside[r.id] === true;
    if (inside && !was) {
      world._rollInside[r.id] = true;
      emit(world, 'rollover', { id: r.id });
    } else if (!inside && was) {
      world._rollInside[r.id] = false;
    }
  }
}

// --- main step --------------------------------------------------------------

function substep(world, input, dt) {
  const b = world.ball;
  const cfg = world.cfg;
  world._kick = false;
  updateFlippers(world, input, dt);
  updateSpinner(world, dt);
  if (world._sinkCd > 0) world._sinkCd -= dt;

  if (input.nudge && world._nudgeCd <= 0 && b.mode === 'live') {
    const dir = input.nudge;
    const imp = cfg.nudge.impulse;
    if (dir === 'left') {
      b.vx += imp;
      world.shake.x = -6;
    } else if (dir === 'right') {
      b.vx -= imp;
      world.shake.x = 6;
    } else if (dir === 'up') {
      b.vy -= imp;
      world.shake.y = 6;
    }
    world._nudgeCd = cfg.nudge.cooldown;
    world._kick = true;
    emit(world, 'nudge', { dir });
  }
  if (world._nudgeCd > 0) world._nudgeCd -= dt;

  const px = b.x;
  const py = b.y;
  const pvx = b.vx;
  const pvy = b.vy;

  if (b.mode === 'plunger') {
    b.x = world.table.plunger.x;
    b.y = world.table.plunger.restY;
    b.vx = 0;
    b.vy = 0;
    if (input.plunger) {
      world.plunger.held = true;
      world.plunger.charge = Math.min(1, world.plunger.charge + dt / Math.max(1e-3, cfg.plunger.chargeTime));
    } else if (world.plunger.held) {
      const t = world.plunger.charge;
      const speed = cfg.plunger.minSpeed + (cfg.plunger.maxSpeed - cfg.plunger.minSpeed) * t;
      b.vy = -speed;
      b.vx = 0;
      b.mode = 'live';
      world.plunger.held = false;
      world.plunger.charge = 0;
      world._kick = true;
      emit(world, 'launch', { speed });
    }
  } else if (b.mode === 'held') {
    b.holdT -= dt;
    if (b.holdT <= 0) ejectHeld(world);
  } else if (b.mode === 'ramp') {
    rideRamp(world, dt);
  } else if (b.mode === 'live') {
    b.vy += cfg.gravity * dt;
    const keep = Math.max(0, 1 - cfg.damping * dt);
    b.vx *= keep;
    b.vy *= keep;
    b.x += b.vx * dt;
    b.y += b.vy * dt;

    if (!checkRampEntry(world, px, py, pvx, pvy)) {
      spinCross(world, px, py, b.x, b.y);
      resolveContacts(world);
      if (b.mode === 'live') {
        checkSink(world);
      }
      if (b.mode === 'live' && b.y > world.table.drainY) {
        b.mode = 'drained';
        world._gatePass = {};
        b.vx = 0;
        b.vy = 0;
        emit(world, 'drain', {});
      } else if (b.mode === 'live' && b.vy > 0 && b.y >= world.table.plunger.restY && b.x > world.table.plunger.laneX0 + 8) {
        // Weak launch fell back onto the plunger tip.
        b.mode = 'plunger';
        world._gatePass = {};
        b.x = world.table.plunger.x;
        b.y = world.table.plunger.restY;
        b.vx = 0;
        b.vy = 0;
        world._kick = true;
        world._rollInside = {};
      }
      if (b.mode === 'live') checkRollovers(world);
    }
  }

  // Hard speed cap on every sub-step, whatever mode the ball is in.
  const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
  if (sp > cfg.maxSpeed) {
    const k = cfg.maxSpeed / sp;
    b.vx *= k;
    b.vy *= k;
  }

  world._near = cellOf(world, b.x, b.y);
  if (world._substepHook) world._substepHook(world, px, py, pvx, pvy);
}

export function stepWorld(world, input) {
  const cfg = world.cfg;
  world.events.length = 0;
  const inp = input || {};
  const steps = Math.max(1, Math.round(cfg.substeps || 10));
  const dt = FRAME / steps;
  for (let s = 0; s < steps; s++) substep(world, inp, dt);

  for (const k in world.flash) {
    const v = world.flash[k] - FRAME;
    if (v <= 0) delete world.flash[k];
    else world.flash[k] = v;
  }
  world.shake.x *= 0.85;
  world.shake.y *= 0.85;
  if (Math.abs(world.shake.x) < 0.01) world.shake.x = 0;
  if (Math.abs(world.shake.y) < 0.01) world.shake.y = 0;
  world.frame++;
  return world;
}

export function serveBall(world) {
  const b = world.ball;
  const p = world.table.plunger;
  b.x = p.x;
  b.y = p.restY;
  b.vx = 0;
  b.vy = 0;
  b.r = world.table.ballR;
  b.mode = 'plunger';
  b.rampId = null;
  b.rampS = 0;
  b.holdId = null;
  b.holdT = 0;
  world.plunger.charge = 0;
  world.plunger.held = false;
  world._sinkCd = 0;
  world._rollInside = {};
  world._gatePass = {};
  return world;
}

export function resetDrops(world, bank) {
  for (const d of world.table.drops) {
    if (!bank || d.bank === bank) world.drops[d.id] = false;
  }
  return world;
}

export function setFlippersEnabled(world, on) {
  world.flippersEnabled = !!on;
  if (!on) {
    for (const id in world.flippers) world.flippers[id].up = false;
  }
  return world;
}

export function ballEnergy(world) {
  const b = world.ball;
  return 0.5 * (b.vx * b.vx + b.vy * b.vy) + world.cfg.gravity * (world.table.h - b.y);
}

