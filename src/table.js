// Brine and Brass — table geometry (lane P).
// Table space: 420 x 540, origin top-left, y grows down toward the flippers.
// All walls are capsules; ball containment is the closed `outline` polygon.
// No DOM, no randomness, no clocks: pure data.

const W = 420;
const H = 540;
const BALL_R = 7;

// Outer wall radius. The ball radius is 7, so the legal centre region is inset
// 13 px from every wall centreline.
const OUTER_R = 6;

// Point on a circle (y-down frame: angle 0 = +x, PI/2 = +y / down).
function pt(cx, cy, r, a) {
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

// Tessellate a circular arc into a chain of capsule points. Inclusive of both ends.
function arcPoints(cx, cy, r, a0, a1, segments) {
  const pts = [];
  const n = Math.max(1, segments | 0);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(pt(cx, cy, r, a0 + (a1 - a0) * t));
  }
  return pts;
}

// Chain of capsules through a list of points.
function chain(prefix, pts, r, kind, extra) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    out.push({
      id: prefix + i,
      a: pts[i],
      b: pts[i + 1],
      r,
      kind: kind || 'wall',
      ...(extra || {}),
    });
  }
  return out;
}

// Catmull-Rom smoothing: returns a dense polyline through the control points.
function smoothPath(control, perSegment) {
  const n = perSegment || 6;
  const ctrl = [control[0], ...control, control[control.length - 1]];
  const out = [];
  for (let i = 1; i < ctrl.length - 2; i++) {
    const p0 = ctrl[i - 1];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[i + 2];
    for (let s = 0; s < n; s++) {
      const t = s / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  out.push(control[control.length - 1]);
  return out;
}

// Mirror helper for right-hand parts. The playfield's horizontal axis of
// symmetry is x = 196 (table centre 210 minus the plunger lane offset 14).
function mx(x) {
  return 392 - x;
}

const arc = arcPoints(210, 210, 198, Math.PI, 2 * Math.PI, 24);
const arcWalls = chain('arc', arc, OUTER_R, 'wall');

const walls = [
  // Outer shell.
  { id: 'outerL', a: [12, 540], b: [12, 210], r: OUTER_R, kind: 'wall' },
  { id: 'outerR', a: [408, 540], b: [408, 210], r: OUTER_R, kind: 'wall' },
  ...arcWalls,

  // Plunger lane. The inner wall ends at y=236 (see design note: the 198-radius
  // top arc leaves no legal ball centre above ~191 at x=394), just below the gate.
  { id: 'plungerWall', a: [380, 540], b: [380, 236], r: 5, kind: 'wall' },
  // One-way lane gate: a ball moving up (v . (0,-1) > 0) passes; a ball moving
  // down is blocked, so nothing re-enters the lane from the playfield. The gate
  // slopes up to the right so a ball resting on top rolls off into the playfield.
  { id: 'plungerGate', a: [388, 232], b: [408, 226], r: 2, kind: 'gate', oneWay: { nx: 0, ny: -1 } },

  // Inlane guides (mirrored). The guide ends ON the flipper pivot so the ball
  // rolls onto the flipper and a raised flipper can always hit it; the overlap
  // also closes the gap nothing may pass through.
  { id: 'guideL', a: [44, 412], b: [126, 468], r: 6, kind: 'wall' },
  { id: 'guideR', a: [mx(44), 412], b: [mx(126), 468], r: 6, kind: 'wall' },

  // Outlane dividers (mirrored), straight down to the drain.
  { id: 'outdivL', a: [44, 330], b: [44, 400], r: 5, kind: 'wall' },
  { id: 'outdivR', a: [mx(44), 330], b: [mx(44), 400], r: 5, kind: 'wall' },

  // Slingshot passive sides (mirrored). Kicker faces live in `slings`.
  { id: 'slingSideL1', a: [76, 346], b: [76, 398], r: 5, kind: 'rubber' },
  { id: 'slingSideL2', a: [76, 398], b: [114, 422], r: 5, kind: 'rubber' },
  { id: 'slingSideR1', a: [mx(76), 346], b: [mx(76), 398], r: 5, kind: 'rubber' },
  { id: 'slingSideR2', a: [mx(76), 398], b: [mx(114), 422], r: 5, kind: 'rubber' },
];

// Lane dividers are four separate vertical capsules.
for (const x of [142, 178, 214, 250]) {
  walls.push({ id: 'laneDiv' + x, a: [x, 44], b: [x, 80], r: 3, kind: 'wall' });
}

// Right orbit guide and lower deflector.
walls.push(
  { id: 'orbitGuide', a: [334, 76], b: [334, 250], r: 5, kind: 'wall' },
  // Orbit exit deflector: a steep rail across the 346..380 lane, below the
  // shortened orbit guide (no guide/deflector V pocket). A descending orbit
  // ball bounces down-left along it and lands on U's blade around mid-blade,
  // instead of hitting U's pivot or the right outlane.
  { id: 'orbitDeflector', a: [334, 310], b: [372, 270], r: 4, kind: 'wall' }
);

// Ramp mouths: short side stubs below each entry line (mirrored pairs). They
// start below the line so a ball above the mouth cannot wedge on a stub end.
for (const sx of [64]) {
  walls.push({ id: 'rampLside' + sx, a: [sx, 186], b: [sx, 200], r: 3, kind: 'wall' });
}
for (const sx of [290]) {
  walls.push({ id: 'rampRside' + sx, a: [sx, 186], b: [sx, 200], r: 3, kind: 'wall' });
}

// The wreck bank stands clear of the outer wall (the backing wall from the
// starting layout created a ball-trapping slot against the wall, so it is
// omitted; the bank is hit from the playfield side).

const posts = [
  { id: 'postA', x: 120, y: 240, r: 5 },
  { id: 'postB', x: 262, y: 240, r: 5 },
];

const bumpers = [
  { id: 'bump1', x: 160, y: 150, r: 15 },
  { id: 'bump2', x: 265, y: 150, r: 15 },
  { id: 'bump3', x: 196, y: 205, r: 15 },
];

const slings = [
  { id: 'slingL', a: [76, 346], b: [114, 422], r: 6 },
  { id: 'slingR', a: [mx(76), 346], b: [mx(114), 422], r: 6 },
];

const drops = [
  { id: 'drop1', bank: 'wreck', a: [40, 221], b: [40, 239], r: 3 },
  { id: 'drop2', bank: 'wreck', a: [40, 243], b: [40, 261], r: 3 },
  { id: 'drop3', bank: 'wreck', a: [40, 265], b: [40, 283], r: 3 },
];

const spinners = [{ id: 'winch', a: [334, 230], b: [380, 230] }];

const rollovers = [
  { id: 'laneA', x: 160, y: 62, r: 8 },
  { id: 'laneB', x: 196, y: 62, r: 8 },
  { id: 'laneC', x: 232, y: 62, r: 8 },
  { id: 'inlaneL', x: 60, y: 372, r: 8 },
  { id: 'inlaneR', x: mx(60), y: 372, r: 8 },
  { id: 'outlaneL', x: 28, y: 440, r: 8 },
  { id: 'outlaneR', x: mx(28), y: 440, r: 8 },
];

// Guided ramp paths: smooth polylines, >= 8 points, ending in the named inlane.
const rampLPath = smoothPath(
  [
    [83, 180],
    [96, 150],
    [112, 122],
    [120, 92],
    [112, 78],
    [92, 86],
    [76, 110],
    [68, 132],
    [60, 160],
    [54, 205],
    [54, 260],
    [56, 320],
    [60, 360],
  ],
  7
);

const rampRPath = smoothPath(
  [
    [309, 180],
    [300, 150],
    [296, 118],
    [304, 88],
    [322, 80],
    [342, 100],
    [354, 120],
    [360, 150],
    [358, 200],
    [358, 250],
    [358, 300],
    [352, 340],
    [332, 360],
  ],
  7
);

const ramps = [
  { id: 'rampL', entry: { a: [64, 180], b: [102, 180] }, path: rampLPath, exitVel: [0, 260] },
  { id: 'rampR', entry: { a: [290, 180], b: [320, 180] }, path: rampRPath, exitVel: [0, 260] },
];

const sinks = [{ id: 'bell', x: 270, y: 285, r: 11, ejectDir: [-0.55, -0.83] }];

const flippers = [
  // Pivots sit 4 px further out than the nominal 130/262 so the swept tips of a
  // simultaneous double-flip always leave the ball a legal slot (the tips pass
  // their closest point to the centreline mid-swing).
  { id: 'L', key: 'left', pivot: [126, 468], len: 56, r0: 8, r1: 5, restAngle: 0.5, upAngle: -0.45 },
  { id: 'R', key: 'right', pivot: [266, 468], len: 56, r0: 8, r1: 5, restAngle: Math.PI - 0.5, upAngle: Math.PI + 0.45 },
  { id: 'U', key: 'right', pivot: [346, 300], len: 42, r0: 6, r1: 4, restAngle: Math.PI - 0.5, upAngle: Math.PI + 0.55 },
];

const plunger = { x: 394, restY: 500, laneX0: 380, laneX1: 408, gateY: 232 };

const lights = [];
function light(id, x, y, r, shape, color, extra) {
  lights.push({ id, x, y, r, shape: shape || 'round', color: color || 'amber', ...(extra || {}) });
}
light('laneA', 160, 62, 9);
light('laneB', 196, 62, 9);
light('laneC', 232, 62, 9);
// Bumper lamps always track the bumper bodies (bump2 moved during tuning).
for (const b of bumpers) light(b.id, b.x, b.y, 12);
light('drop1', 56, 230, 6);
light('drop2', 56, 252, 6);
light('drop3', 56, 274, 6);
light('rampL', 83, 164, 7, 'arrow', 'amber', { rot: -Math.PI / 2 });
light('rampR', 309, 164, 7, 'arrow', 'amber', { rot: -Math.PI / 2 });
light('winch', 357, 230, 7);
light('bell', 270, 285, 13, 'round', 'green');
light('inlaneL', 60, 372, 7);
light('inlaneR', 332, 372, 7);
light('outlaneL', 28, 440, 7, 'arrow', 'red', { rot: Math.PI / 2 });
light('outlaneR', 364, 440, 7, 'arrow', 'red', { rot: Math.PI / 2 });
light('dive', 196, 278, 8, 'label', 'green', { label: 'DIVE' });
light('save', 196, 515, 8, 'label', 'green', { label: 'SAVE' });
for (let i = 0; i < 6; i++) {
  light('rank' + i, 196, 300 + i * 18, 5, 'round', 'amber');
}

// Containment polygon: the legal ball-CENTRE region, i.e. the outer shell
// inset by (wall radius + ball radius) with a 1 px tolerance so a ball resting
// exactly on a wall is still inside. Below the outer walls' end (y=540) there
// is no shell any more, so the polygon widens to the table edges for the drain
// chute (the ball is out of play there, but still live until drainY).
const CENTRE_INSET = OUTER_R + BALL_R - 1;
const outlineArc = arcPoints(210, 210, 198 - CENTRE_INSET, Math.PI, 2 * Math.PI, 24);
const outline = [
  [0, 570],
  [0, 540],
  [12 + CENTRE_INSET, 540],
  [12 + CENTRE_INSET, 210],
  ...outlineArc.slice(1),
  [408 - CENTRE_INSET, 540],
  [420, 540],
  [420, 570],
];

export const TABLE = {
  w: W,
  h: H,
  ballR: BALL_R,
  drainY: 556,
  walls,
  posts,
  bumpers,
  slings,
  drops,
  spinners,
  rollovers,
  ramps,
  sinks,
  flippers,
  plunger,
  lights,
  outline,
};
