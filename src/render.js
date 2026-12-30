// Brine and Brass — lane V renderer.
// The table is painted once into an offscreen canvas inside bake(); draw() composites that bake
// and paints only the live layer (lamps, drop targets, spinner, flippers, ramps, plunger, ball,
// particles). No DOM is touched at import time.

const TAU = Math.PI * 2;

const INK = {
  abyss: '#08212a',
  teal: '#0f3b44',
  tealHi: '#1d6069',
  mahogany: '#5a2e1a',
  mahoganyLit: '#7a4326',
  mahoganyDark: '#2a130a',
  woodHi: '#b7774a',
  brass: '#b8862b',
  brassHi: '#f1cf7a',
  brassDark: '#6b4a12',
  rubber: '#e9e3d2',
  rubberDark: '#8f887a',
};

const LAMP_RGB = { amber: [255, 181, 52], green: [63, 224, 176], red: [255, 74, 61] };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function pt(p) { return Array.isArray(p) ? p : [p.x, p.y]; }

function fract(n) { return n - Math.floor(n); }
function rnd(i, s) { return fract(Math.sin(i * 127.1 + (s || 1) * 311.7) * 43758.5453); }

function circlePath(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, TAU); }

function polyPath(g, pts) {
  if (!pts || pts.length < 3) return false;
  g.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = pt(pts[i]);
    if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]);
  }
  g.closePath();
  return true;
}

function segPath(g, a, b) { g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }

function capsule(g, a, b, w, color, cap) {
  g.strokeStyle = color;
  g.lineWidth = Math.max(0.4, w);
  g.lineCap = cap || 'round';
  g.lineJoin = 'round';
  segPath(g, a, b);
  g.stroke();
}

function upLeftNormal(a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  let nx = -dy / l, ny = dx / l;
  if (nx + ny > 0) { nx = -nx; ny = -ny; }
  return [nx, ny];
}

// Tapered capsule in a frame whose +x axis runs from pivot to tip.
function flipperPath(g, len, r0, r1) {
  g.beginPath();
  g.arc(0, 0, r0, -Math.PI / 2, Math.PI / 2, false);
  g.lineTo(len, r1);
  g.arc(len, 0, r1, Math.PI / 2, -Math.PI / 2, false);
  g.closePath();
}

// Arrow polygon pointing up (-y) in local space, rotated by rot, centred at x,y.
function arrowPath(g, x, y, r, rot) {
  const s = Math.sin(rot || 0), c = Math.cos(rot || 0);
  const pts = [
    [0, -1.3 * r], [0.9 * r, -0.1 * r], [0.38 * r, -0.1 * r],
    [0.38 * r, 1.0 * r], [-0.38 * r, 1.0 * r], [-0.38 * r, -0.1 * r],
    [-0.9 * r, -0.1 * r],
  ];
  g.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const px = x + pts[i][0] * c - pts[i][1] * s;
    const py = y + pts[i][0] * s + pts[i][1] * c;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
}

function lampPath(g, L, x, y, r) {
  if (L.shape === 'arrow') arrowPath(g, x, y, r * 1.08, L.rot || 0);
  else circlePath(g, x, y, r);
}

export function createRenderer(table) {
  const T = table || {};
  const TW = Number(T.w) || 420;
  const TH = Number(T.h) || 540;

  let baked = null;
  let lastTime = null;
  const particles = [];
  const MAX_PARTICLES = 200;

  /* ------------------------------------------------------------------ *
   *  bake — the painted table
   * ------------------------------------------------------------------ */

  function bake(pixelScale) {
    const ps = clamp(Number(pixelScale) || 1, 0.5, 4);
    let cv = null;
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        cv = document.createElement('canvas');
      } else if (typeof OffscreenCanvas !== 'undefined') {
        cv = new OffscreenCanvas(1, 1);
      }
    } catch (err) {
      cv = null;
    }
    if (!cv) return baked;
    cv.width = Math.max(1, Math.round(TW * ps));
    cv.height = Math.max(1, Math.round(TH * ps));
    const g = cv.getContext('2d');
    if (!g) return baked;
    g.setTransform(ps, 0, 0, ps, 0, 0);
    g.clearRect(0, 0, TW, TH);
    baked = cv;
    paintBake(g, ps);
    return baked;
  }

  function outlineIsClosed() {
    return Array.isArray(T.outline) && T.outline.length >= 3;
  }

  function traceOutline(g) {
    if (outlineIsClosed()) return polyPath(g, T.outline);
    // Fallback silhouette if the table lane has not supplied an outline yet.
    const x = TW * 0.03, y = TH * 0.02, w = TW * 0.94, h = TH * 0.96, r = 26;
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y);
    g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r);
    g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r);
    g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
    return true;
  }

  function near2(p, q) {
    return Math.abs(p[0] - q[0]) < 1.5 && Math.abs(p[1] - q[1]) < 1.5;
  }

  // A slingshot's plastic is the triangle bounded by its kicker face and its two
  // passive rubber walls; derive the third corner from those walls (no coordinates).
  function slingGeom(sl) {
    const a = pt(sl.a), b = pt(sl.b);
    const r = Math.max(2, sl.r || 4);
    const mxp = (a[0] + b[0]) / 2;
    const myp = (a[1] + b[1]) / 2;
    let nx = -(b[1] - a[1]), ny = b[0] - a[0];
    const nl = Math.hypot(nx, ny) || 1;
    nx /= nl; ny /= nl;
    if ((TW * 0.5 - mxp) * nx + (TH * 0.58 - myp) * ny < 0) { nx = -nx; ny = -ny; }
    let third = null, best = Infinity;
    for (const w of T.walls || []) {
      if ((w.kind || 'wall') !== 'rubber') continue;
      const wa = pt(w.a), wb = pt(w.b);
      if (!near2(wa, a) && !near2(wa, b) && !near2(wb, a) && !near2(wb, b)) continue;
      for (const p of [wa, wb]) {
        if (near2(p, a) || near2(p, b)) continue;
        const d = (p[0] - mxp) * nx + (p[1] - myp) * ny;
        if (d < best) { best = d; third = p; }
      }
    }
    if (!third) third = [mxp - nx * 34, myp - ny * 34];
    return {
      a, b, third, r,
      mx: mxp, my: myp, nx, ny,
      cx: (a[0] + b[0] + third[0]) / 3,
      cy: (a[1] + b[1] + third[1]) / 3,
      bandW: Math.min(r * 2, 8),
    };
  }

  function rivet(g, x, y, r, tint) {
    const rg = g.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.08, x, y, r);
    rg.addColorStop(0, tint || '#ffe6a8');
    rg.addColorStop(0.55, '#c79a3a');
    rg.addColorStop(1, '#5e3f0e');
    circlePath(g, x, y, r);
    g.fillStyle = rg;
    g.fill();
    g.strokeStyle = 'rgba(20,10,2,0.55)';
    g.lineWidth = Math.max(0.4, r * 0.3);
    g.stroke();
  }

  function paintBake(g, ps) {
    const S = ps;
    const walls = T.walls || [];
    const posts = T.posts || [];
    const bumpers = T.bumpers || [];
    const slings = T.slings || [];
    const rollovers = T.rollovers || [];
    const ramps = T.ramps || [];
    const sinks = T.sinks || [];
    const flippers = T.flippers || [];
    const lights = T.lights || [];

    /* ---------- cabinet ---------- */
    (function cabinet() {
      const base = g.createLinearGradient(0, 0, TW, TH);
      base.addColorStop(0, '#241407');
      base.addColorStop(0.5, '#170d06');
      base.addColorStop(1, '#25130a');
      g.fillStyle = base;
      g.fillRect(0, 0, TW, TH);
      for (let x = 0; x < TW; x += 27) {
        g.fillStyle = x % 54 === 0 ? 'rgba(255,180,110,0.035)' : 'rgba(0,0,0,0.17)';
        g.fillRect(x, 0, 2, TH);
      }
      for (let i = 0; i < 90; i++) {
        const x = rnd(i, 3) * TW;
        const y0 = rnd(i, 7) * TH;
        const len = 60 + rnd(i, 11) * 190;
        g.strokeStyle = i % 3 ? 'rgba(0,0,0,0.10)' : 'rgba(255,190,120,0.030)';
        g.lineWidth = 0.8;
        g.beginPath();
        g.moveTo(x, y0);
        g.quadraticCurveTo(x + (rnd(i, 13) - 0.5) * 12, y0 + len * 0.5, x + (rnd(i, 17) - 0.5) * 6, y0 + len);
        g.stroke();
      }
    })();

    /* ---------- playfield inside the outline ---------- */
    g.save();
    traceOutline(g);
    g.clip();

    (function playfield() {
      const pg = g.createLinearGradient(0, 24, 0, TH);
      pg.addColorStop(0, INK.tealHi);
      pg.addColorStop(0.22, INK.teal);
      pg.addColorStop(0.62, '#0a2c35');
      pg.addColorStop(1, INK.abyss);
      g.fillStyle = pg;
      g.fillRect(0, 0, TW, TH);

      const dome = g.createRadialGradient(TW * 0.30, 66, 14, TW * 0.34, 120, TH * 0.9);
      dome.addColorStop(0, 'rgba(96,196,194,0.20)');
      dome.addColorStop(0.45, 'rgba(30,110,120,0.10)');
      dome.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = dome;
      g.fillRect(0, 0, TW, TH);

      // painted sonar rings under the bumpers
      const cx = TW * 0.47, cy = 168;
      g.lineWidth = 1.2;
      for (let r = 46; r < 340; r += 34) {
        g.strokeStyle = 'rgba(120,230,215,' + (0.075 - r * 0.00012) + ')';
        circlePath(g, cx, cy, r);
        g.stroke();
      }
      g.save();
      g.globalAlpha = 0.07;
      g.fillStyle = '#7fe8d0';
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, 300, -1.92, -1.30);
      g.closePath();
      g.fill();
      g.restore();

      // faint deck plank seams
      g.strokeStyle = 'rgba(0,0,0,0.055)';
      g.lineWidth = 1;
      for (let y = 84; y < TH - 40; y += 46) {
        g.beginPath();
        g.moveTo(20, y);
        g.quadraticCurveTo(TW * 0.5, y + 4, TW - 20, y);
        g.stroke();
      }

      // painted compass rose low on the field
      const rx = TW * 0.5, ry = TH * 0.66;
      g.save();
      g.translate(rx, ry);
      g.globalAlpha = 0.06;
      g.strokeStyle = '#c9a35a';
      g.lineWidth = 1;
      circlePath(g, 0, 0, 52);
      g.stroke();
      circlePath(g, 0, 0, 40);
      g.stroke();
      for (let i = 0; i < 8; i++) {
        g.rotate(TAU / 8);
        g.beginPath();
        g.moveTo(0, -52);
        g.lineTo(3, -42);
        g.lineTo(0, -40);
        g.lineTo(-3, -42);
        g.closePath();
        g.stroke();
      }
      g.restore();
    })();

    (function wreck() {
      g.save();
      g.translate(TW * 0.47, 196);
      g.rotate(-0.11);
      g.beginPath();
      g.moveTo(-120, -12);
      g.quadraticCurveTo(-96, 32, -40, 41);
      g.lineTo(44, 41);
      g.quadraticCurveTo(108, 32, 126, -4);
      g.quadraticCurveTo(86, -33, 30, -30);
      g.quadraticCurveTo(-40, -36, -120, -12);
      g.closePath();
      const hg = g.createLinearGradient(0, -40, 0, 46);
      hg.addColorStop(0, 'rgba(3,16,20,0.34)');
      hg.addColorStop(1, 'rgba(2,10,13,0.62)');
      g.fillStyle = hg;
      g.fill();
      g.strokeStyle = 'rgba(120,200,190,0.055)';
      g.lineWidth = 1.2;
      g.stroke();
      g.strokeStyle = 'rgba(150,210,200,0.045)';
      g.lineWidth = 0.9;
      for (let x = -96; x <= 104; x += 22) {
        g.beginPath();
        g.moveTo(x, -4 + Math.abs(x) * 0.04);
        g.lineTo(x - 6, 37);
        g.stroke();
      }
      g.strokeStyle = 'rgba(4,18,22,0.55)';
      g.lineWidth = 4.4;
      g.beginPath();
      g.moveTo(24, -28);
      g.lineTo(52, -86);
      g.stroke();
      g.lineWidth = 1.8;
      g.beginPath();
      g.moveTo(32, -62);
      g.lineTo(68, -69);
      g.stroke();
      g.fillStyle = 'rgba(4,16,20,0.48)';
      g.fillRect(-58, -47, 20, 33);
      g.restore();

      // silt halo
      g.save();
      g.globalCompositeOperation = 'screen';
      const silt = g.createRadialGradient(TW * 0.47, 204, 20, TW * 0.47, 204, 190);
      silt.addColorStop(0, 'rgba(80,150,140,0.055)');
      silt.addColorStop(1, 'rgba(80,150,140,0)');
      g.fillStyle = silt;
      g.fillRect(0, 0, TW, TH);
      g.restore();
    })();

    // etched ramp routes under the live ramp layer
    (function rampEtch() {
      g.save();
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const rp of ramps) {
        const path = rp.path || [];
        if (path.length < 2) continue;
        g.strokeStyle = 'rgba(190,240,230,0.045)';
        g.lineWidth = 18;
        g.beginPath();
        path.forEach((p, i) => {
          const q = pt(p);
          if (i === 0) g.moveTo(q[0], q[1]); else g.lineTo(q[0], q[1]);
        });
        g.stroke();
        g.strokeStyle = 'rgba(210,248,238,0.10)';
        g.lineWidth = 1.3;
        g.setLineDash([3, 5]);
        g.stroke();
        g.setLineDash([]);
      }
      g.restore();
    })();

    /* ---------- plumbing + raised parts ---------- */
    for (const snk of sinks) paintSink(g, snk);
    for (const wl of walls) paintWall(g, wl);
    for (const p of posts) paintPost(g, p);
    for (const bp of bumpers) paintBumper(g, bp);
    for (const sl of slings) paintSling(g, sl);
    for (const ro of rollovers) paintRollover(g, ro);
    for (const rp of ramps) paintRampMouth(g, rp);
    paintPlungerGroove(g);

    // flipper rest positions are painted as faint wear circles under the live flippers
    for (const f of flippers) {
      if (!f || !f.pivot) continue;
      const p = pt(f.pivot);
      g.save();
      g.globalAlpha = 0.25;
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.beginPath();
      g.ellipse(p[0] + 2, p[1] + 3, (f.r0 || 8) * 1.3, (f.r0 || 8) * 1.1, 0, 0, TAU);
      g.fill();
      g.restore();
    }

    paintRivets(g);
    paintLamps(g);
    paintLighting(g);
    g.restore();

    paintApron(g);
    paintFrame(g);

    /* ---------- nested painters ---------- */

    function paintSink(painter, snk) {
      const x = snk.x, y = snk.y, r = snk.r || 11;
      painter.save();
      painter.shadowColor = 'rgba(0,0,0,0.6)';
      painter.shadowBlur = 8 * S;
      painter.shadowOffsetX = 3 * S;
      painter.shadowOffsetY = 4 * S;
      circlePath(painter, x, y, r + 7);
      const collar = painter.createRadialGradient(x - 3, y - 4, 2, x, y, r + 8);
      collar.addColorStop(0, INK.brassHi);
      collar.addColorStop(0.45, INK.brass);
      collar.addColorStop(1, INK.brassDark);
      painter.fillStyle = collar;
      painter.fill();
      painter.restore();

      circlePath(painter, x, y, r + 1.5);
      painter.fillStyle = '#08181c';
      painter.fill();
      const hole = painter.createRadialGradient(x - 2, y - 3, 1, x, y, r + 2);
      hole.addColorStop(0, '#010607');
      hole.addColorStop(0.7, '#061418');
      hole.addColorStop(1, '#123036');
      painter.fillStyle = hole;
      painter.fill();

      painter.strokeStyle = 'rgba(184,134,43,0.5)';
      painter.lineWidth = 1.4;
      painter.beginPath();
      painter.arc(x, y + 2, r * 0.62, Math.PI * 1.1, Math.PI * 1.9);
      painter.stroke();
      for (let i = 0; i < 3; i++) {
        const a = Math.PI * (1.15 + i * 0.35);
        circlePath(painter, x + Math.cos(a) * r * 0.38, y + 3 + Math.sin(a) * r * 0.38, 1.1);
        painter.fillStyle = 'rgba(241,207,122,0.5)';
        painter.fill();
      }
      for (let i = 0; i < 8; i++) {
        const a = i / 8 * TAU + Math.PI / 8;
        rivet(painter, x + Math.cos(a) * (r + 4), y + Math.sin(a) * (r + 4), 1.5);
      }
      // air hose curling out of the collar
      painter.save();
      painter.strokeStyle = 'rgba(20,54,56,0.8)';
      painter.lineWidth = 3;
      painter.lineCap = 'round';
      painter.beginPath();
      painter.moveTo(x + r + 3, y - 4);
      painter.bezierCurveTo(x + 34, y - 30, x + 20, y - 58, x + 52, y - 66);
      painter.stroke();
      painter.strokeStyle = 'rgba(130,190,180,0.18)';
      painter.lineWidth = 0.9;
      painter.stroke();
      painter.restore();

      painter.font = '600 6px Impact, "Arial Narrow Bold", sans-serif';
      painter.textAlign = 'center';
      painter.textBaseline = 'middle';
      painter.fillStyle = 'rgba(201,163,90,0.78)';
      painter.fillText('DIVING BELL', x, y + r + 13, 70);
    }

    function paintWall(painter, wl) {
      const a = pt(wl.a), b = pt(wl.b);
      const r = Math.max(1, wl.r || 3);
      const kind = wl.kind || 'wall';
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.5) return;

      if (kind === 'gate') {
        painter.save();
        painter.shadowColor = 'rgba(0,0,0,0.5)';
        painter.shadowBlur = 4 * S;
        painter.shadowOffsetX = 2 * S;
        painter.shadowOffsetY = 3 * S;
        capsule(painter, a, b, Math.max(2, r * 1.1), INK.brass);
        painter.restore();
        capsule(painter, a, b, Math.max(0.8, r * 0.35), INK.brassHi);
        for (const p of [a, b]) {
          circlePath(painter, p[0], p[1], Math.max(2, r * 0.9));
          painter.fillStyle = INK.brassDark;
          painter.fill();
        }
        return;
      }

      if (kind === 'rubber') {
        painter.save();
        painter.shadowColor = 'rgba(0,0,0,0.45)';
        painter.shadowBlur = 4 * S;
        painter.shadowOffsetX = 2 * S;
        painter.shadowOffsetY = 3 * S;
        capsule(painter, a, b, r * 2 + 1.6, '#5c574c');
        painter.restore();
        capsule(painter, a, b, r * 2, INK.rubber);
        capsule(painter, a, b, Math.max(0.6, r * 2 - 1.8), '#d7d0bf');
        const n = upLeftNormal(a, b);
        const off = [n[0] * r * 0.55, n[1] * r * 0.55];
        capsule(painter, [a[0] + off[0], a[1] + off[1]], [b[0] + off[0], b[1] + off[1]], Math.max(1, r * 0.5), '#fbf6e8');
        return;
      }

      painter.save();
      painter.shadowColor = 'rgba(0,0,0,0.55)';
      painter.shadowBlur = 6 * S;
      painter.shadowOffsetX = 3 * S;
      painter.shadowOffsetY = 4 * S;
      capsule(painter, a, b, r * 2.25, INK.mahoganyDark);
      painter.restore();
      capsule(painter, a, b, r * 2, INK.mahogany);
      capsule(painter, a, b, Math.max(1.2, r * 2 - 3.2), INK.mahoganyLit);
      const n = upLeftNormal(a, b);
      const off = [n[0] * r * 0.62, n[1] * r * 0.62];
      capsule(painter, [a[0] + off[0], a[1] + off[1]], [b[0] + off[0], b[1] + off[1]], Math.max(1, r * 0.55), INK.woodHi);

      if (kind === 'rail') {
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const cx = TW * 0.5, cy = TH * 0.55;
        let gx = -n[0], gy = -n[1];
        if ((cx - m[0]) * gx + (cy - m[1]) * gy < 0) { gx = -gx; gy = -gy; }
        const goff = [gx * r * 0.8, gy * r * 0.8];
        capsule(painter, [a[0] + goff[0], a[1] + goff[1]], [b[0] + goff[0], b[1] + goff[1]], Math.max(1.4, r * 0.8), INK.brass);
        capsule(
          painter,
          [a[0] + goff[0] + gx * 1.2, a[1] + goff[1] + gy * 1.2],
          [b[0] + goff[0] + gx * 1.2, b[1] + goff[1] + gy * 1.2],
          Math.max(0.6, r * 0.28),
          INK.brassHi
        );
      }

      if (len > 24 && r > 3) {
        painter.save();
        painter.globalAlpha = 0.25;
        painter.strokeStyle = '#2c150b';
        painter.lineWidth = 0.7;
        const steps = Math.max(2, Math.floor(len / 9));
        for (let i = 1; i < steps; i += 2) {
          const t = i / steps;
          const x = a[0] + (b[0] - a[0]) * t;
          const y = a[1] + (b[1] - a[1]) * t;
          const j = (rnd(i, (wl.id || 'x').length) - 0.5) * r;
          painter.beginPath();
          painter.moveTo(x + n[0] * j, y + n[1] * j);
          painter.lineTo(x + ((b[0] - a[0]) / len) * 2.4 + n[0] * j, y + ((b[1] - a[1]) / len) * 2.4 + n[1] * j);
          painter.stroke();
        }
        painter.restore();
      }
    }

    function paintPost(painter, p) {
      const x = p.x, y = p.y, r = Math.max(2, p.r || 5);
      painter.save();
      painter.shadowColor = 'rgba(0,0,0,0.45)';
      painter.shadowBlur = 5 * S;
      painter.shadowOffsetX = 2.5 * S;
      painter.shadowOffsetY = 3.5 * S;
      circlePath(painter, x, y, r + 2);
      painter.fillStyle = '#4c463c';
      painter.fill();
      painter.restore();
      const rg = painter.createRadialGradient(x - r * 0.4, y - r * 0.4, 0.5, x, y, r + 2);
      rg.addColorStop(0, '#fbf6e8');
      rg.addColorStop(0.55, INK.rubber);
      rg.addColorStop(1, INK.rubberDark);
      circlePath(painter, x, y, r + 2);
      painter.fillStyle = rg;
      painter.fill();
      circlePath(painter, x, y, r * 0.52);
      painter.fillStyle = '#211a10';
      painter.fill();
      painter.strokeStyle = 'rgba(255,250,238,0.5)';
      painter.lineWidth = 0.8;
      painter.beginPath();
      painter.arc(x, y, r + 0.6, Math.PI * 1.05, Math.PI * 1.6);
      painter.stroke();
    }

    function paintBumper(painter, bp) {
      const x = bp.x, y = bp.y, r = bp.r || 17;
      painter.save();
      painter.shadowColor = 'rgba(0,0,0,0.6)';
      painter.shadowBlur = 9 * S;
      painter.shadowOffsetX = 4 * S;
      painter.shadowOffsetY = 5 * S;
      circlePath(painter, x, y, r + 7);
      const rg = painter.createRadialGradient(x - r * 0.4, y - r * 0.45, 2, x, y, r + 8);
      rg.addColorStop(0, '#7f5b20');
      rg.addColorStop(0.55, '#4a2f0d');
      rg.addColorStop(1, '#1d1205');
      painter.fillStyle = rg;
      painter.fill();
      painter.restore();
      painter.lineWidth = 2.4;
      painter.strokeStyle = INK.brass;
      circlePath(painter, x, y, r + 4.5);
      painter.stroke();
      painter.lineWidth = 0.9;
      painter.strokeStyle = INK.brassHi;
      circlePath(painter, x, y, r + 5.4);
      painter.stroke();
      circlePath(painter, x, y, r);
      const skirt = painter.createRadialGradient(x - r * 0.3, y - r * 0.4, 1, x, y, r);
      skirt.addColorStop(0, '#3a2408');
      skirt.addColorStop(0.7, '#120b03');
      skirt.addColorStop(1, '#241503');
      painter.fillStyle = skirt;
      painter.fill();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU + 0.4;
        rivet(painter, x + Math.cos(a) * (r + 1.5), y + Math.sin(a) * (r + 1.5), 1.6);
      }
      painter.save();
      painter.globalAlpha = 0.5;
      painter.strokeStyle = '#d9a03c';
      painter.lineWidth = 1.1;
      circlePath(painter, x, y, r * 0.72);
      painter.stroke();
      painter.restore();
    }

    function paintSling(painter, sl) {
      const G = slingGeom(sl);
      const tri = [G.a, G.b, G.third];
      const band = G.bandW;

      // raised plastic drop shadow, offset down-right
      painter.save();
      painter.shadowColor = 'rgba(0,0,0,0.55)';
      painter.shadowBlur = 7 * S;
      painter.shadowOffsetX = 3 * S;
      painter.shadowOffsetY = 4 * S;
      polyPath(painter, tri);
      painter.fillStyle = INK.mahoganyDark;
      painter.fill();
      painter.restore();

      // warm translucent amber/brass plastic
      polyPath(painter, tri);
      const pg = painter.createLinearGradient(
        G.mx + G.nx * 28, G.my + G.ny * 28,
        G.mx - G.nx * 26, G.my - G.ny * 26
      );
      pg.addColorStop(0, 'rgba(250,205,120,0.34)');
      pg.addColorStop(0.5, 'rgba(214,160,70,0.22)');
      pg.addColorStop(1, 'rgba(120,80,20,0.32)');
      painter.fillStyle = pg;
      painter.fill();
      painter.strokeStyle = 'rgba(241,207,122,0.5)';
      painter.lineWidth = 0.9;
      polyPath(painter, tri);
      painter.stroke();

      // baked highlight along the upper plastic edge
      painter.save();
      painter.globalAlpha = 0.45;
      painter.strokeStyle = '#ffe9b0';
      painter.lineWidth = 1.4;
      painter.lineCap = 'round';
      painter.beginPath();
      painter.moveTo(G.a[0], G.a[1]);
      painter.lineTo(G.third[0], G.third[1]);
      painter.stroke();
      painter.restore();

      // thin white rubber band on the kicker face
      capsule(painter, G.a, G.b, band + 2, 'rgba(0,0,0,0.45)');
      capsule(painter, G.a, G.b, band, '#f4eedf');
      capsule(painter, G.a, G.b, Math.max(1, band * 0.32), '#fffdf4');

      // rubber posts at the triangle corners
      for (const p of [G.a, G.b, G.third]) paintSlingPost(painter, p, Math.max(3, G.r * 0.8));
    }

    function paintSlingPost(painter, p, pr) {
      painter.save();
      painter.shadowColor = 'rgba(0,0,0,0.4)';
      painter.shadowBlur = 3 * S;
      painter.shadowOffsetX = 1.5 * S;
      painter.shadowOffsetY = 2 * S;
      circlePath(painter, p[0], p[1], pr + 1.6);
      const rg = painter.createRadialGradient(p[0] - pr * 0.4, p[1] - pr * 0.4, 0.4, p[0], p[1], pr + 2);
      rg.addColorStop(0, '#fbf6e8');
      rg.addColorStop(0.55, INK.rubber);
      rg.addColorStop(1, INK.rubberDark);
      painter.fillStyle = rg;
      painter.fill();
      painter.restore();
      painter.strokeStyle = 'rgba(70,66,56,0.6)';
      painter.lineWidth = 0.8;
      circlePath(painter, p[0], p[1], pr + 1.6);
      painter.stroke();
      circlePath(painter, p[0], p[1], Math.max(1.2, pr * 0.45));
      painter.fillStyle = '#2a2218';
      painter.fill();
    }

    function paintRollover(painter, ro) {
      const x = ro.x, y = ro.y, r = ro.r || 8;
      if (/inlane|outlane/.test(ro.id)) {
        painter.save();
        painter.strokeStyle = 'rgba(240,196,110,0.20)';
        painter.lineWidth = 1.8;
        painter.lineCap = 'round';
        for (let i = 0; i < 2; i++) {
          const yy = y - r - 11 - i * 8;
          painter.beginPath();
          painter.moveTo(x - 5, yy - 3);
          painter.lineTo(x, yy + 2);
          painter.lineTo(x + 5, yy - 3);
          painter.stroke();
        }
        painter.restore();
      }
      painter.save();
      painter.shadowColor = 'rgba(0,0,0,0.4)';
      painter.shadowBlur = 3 * S;
      painter.shadowOffsetX = 1.5 * S;
      painter.shadowOffsetY = 2 * S;
      circlePath(painter, x, y, r + 3);
      painter.fillStyle = '#0b1d22';
      painter.fill();
      painter.restore();
      circlePath(painter, x, y, r + 1.6);
      painter.strokeStyle = INK.brassDark;
      painter.lineWidth = 1.6;
      painter.stroke();
      circlePath(painter, x, y, r);
      painter.fillStyle = 'rgba(3,10,12,0.72)';
      painter.fill();
      painter.strokeStyle = 'rgba(201,163,90,0.35)';
      painter.lineWidth = 0.8;
      circlePath(painter, x, y, r - 1.4);
      painter.stroke();
    }

    function paintRampMouth(painter, rp) {
      const e = rp.entry;
      if (!e || !e.a || !e.b) return;
      const a = pt(e.a), b = pt(e.b);
      capsule(painter, a, b, 12, 'rgba(2,10,12,0.9)');
      painter.save();
      painter.shadowColor = 'rgba(0,0,0,0.55)';
      painter.shadowBlur = 5 * S;
      painter.shadowOffsetX = 2 * S;
      painter.shadowOffsetY = 3 * S;
      capsule(painter, a, b, 5.5, INK.brass);
      painter.restore();
      const n = upLeftNormal(a, b);
      capsule(painter, [a[0] + n[0] * 1.4, a[1] + n[1] * 1.4], [b[0] + n[0] * 1.4, b[1] + n[1] * 1.4], 1.4, INK.brassHi);
      for (const p of [a, b]) {
        circlePath(painter, p[0], p[1], 3.4);
        const pg = painter.createRadialGradient(p[0] - 1, p[1] - 1, 0.3, p[0], p[1], 3.6);
        pg.addColorStop(0, INK.brassHi);
        pg.addColorStop(1, INK.brassDark);
        painter.fillStyle = pg;
        painter.fill();
      }
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      painter.save();
      painter.globalAlpha = 0.55;
      painter.strokeStyle = '#ffd98a';
      painter.lineWidth = 1.5;
      painter.lineCap = 'round';
      for (let i = 0; i < 2; i++) {
        const yy = my - 3 - i * 5;
        painter.beginPath();
        painter.moveTo(mx - 4, yy + 3);
        painter.lineTo(mx, yy);
        painter.lineTo(mx + 4, yy + 3);
        painter.stroke();
      }
      painter.restore();
    }

    function paintPlungerGroove(painter) {
      const pl = T.plunger;
      if (!pl) return;
      const x0 = Math.min(pl.laneX0 || TW - 40, pl.laneX1 || TW - 12);
      const x1 = Math.max(pl.laneX0 || TW - 40, pl.laneX1 || TW - 12);
      const top = (pl.gateY || 150) + 4;
      painter.save();
      painter.fillStyle = 'rgba(3,14,17,0.5)';
      painter.beginPath();
      painter.moveTo(x0 + 3, top);
      painter.lineTo(x1 - 3, top);
      painter.lineTo(x1 - 3, TH - 8);
      painter.lineTo(x0 + 3, TH - 8);
      painter.closePath();
      painter.fill();
      const shade = painter.createLinearGradient(x0, 0, x1, 0);
      shade.addColorStop(0, 'rgba(0,0,0,0.5)');
      shade.addColorStop(0.2, 'rgba(0,0,0,0)');
      shade.addColorStop(0.8, 'rgba(0,0,0,0)');
      shade.addColorStop(1, 'rgba(0,0,0,0.5)');
      painter.fillStyle = shade;
      painter.fillRect(x0 + 3, top, x1 - x0 - 6, TH - 8 - top);
      // brass wear strips along the groove
      capsule(painter, [x0 + 5, top + 2], [x0 + 5, TH - 10], 1.2, 'rgba(184,134,43,0.5)');
      capsule(painter, [x1 - 5, top + 2], [x1 - 5, TH - 10], 1.2, 'rgba(184,134,43,0.5)');
      // coil spring hint at the bottom
      const cxp = (x0 + x1) / 2;
      painter.strokeStyle = 'rgba(201,163,90,0.28)';
      painter.lineWidth = 1.1;
      for (let i = 0; i < 5; i++) {
        const yy = TH - 34 + i * 4;
        painter.beginPath();
        painter.moveTo(cxp - 8, yy);
        painter.lineTo(cxp + 8, yy + 2.4);
        painter.stroke();
      }
      painter.restore();
    }

    function paintRivets(painter) {
      for (const wl of walls) {
        const kind = wl.kind || 'wall';
        if (kind !== 'wall' && kind !== 'rail') continue;
        const a = pt(wl.a), b = pt(wl.b);
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 28) continue;
        const r = Math.max(1, wl.r || 3);
        const n = upLeftNormal(a, b);
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        let ix = n[0], iy = n[1];
        if ((TW * 0.5 - m[0]) * ix + (TH * 0.55 - m[1]) * iy < 0) { ix = -ix; iy = -iy; }
        const steps = Math.max(1, Math.floor(len / 36));
        for (let i = 1; i <= steps; i++) {
          const t = i / (steps + 1);
          const x = a[0] + (b[0] - a[0]) * t + ix * r * 0.5;
          const y = a[1] + (b[1] - a[1]) * t + iy * r * 0.5;
          rivet(painter, x, y, Math.max(1.1, r * 0.42));
        }
      }
    }

    function paintLamps(painter) {
      for (const L of lights) {
        if (!Number.isFinite(L.x) || !Number.isFinite(L.y)) continue;
        const r = L.r || 6;
        const rgb = LAMP_RGB[L.color] || LAMP_RGB.amber;
        lampPath(painter, L, L.x, L.y, r + 1.6);
        painter.fillStyle = 'rgba(0,0,0,0.55)';
        painter.fill();
        lampPath(painter, L, L.x, L.y, r);
        const glass = painter.createRadialGradient(L.x - r * 0.3, L.y - r * 0.35, 0.4, L.x, L.y, r);
        glass.addColorStop(0, 'rgba(' + (rgb[0] * 0.30 | 0) + ',' + (rgb[1] * 0.30 | 0) + ',' + (rgb[2] * 0.30 | 0) + ',0.65)');
        glass.addColorStop(1, 'rgba(2,8,10,0.85)');
        painter.fillStyle = glass;
        painter.fill();
        painter.strokeStyle = 'rgba(241,207,122,0.55)';
        painter.lineWidth = 0.8;
        lampPath(painter, L, L.x, L.y, r + 0.6);
        painter.stroke();
        if (L.label) {
          painter.font = '600 6px Impact, "Arial Narrow Bold", sans-serif';
          painter.textAlign = 'center';
          painter.textBaseline = 'middle';
          painter.fillStyle = 'rgba(201,163,90,0.8)';
          painter.fillText(String(L.label).toUpperCase(), L.x, L.y + r + 7, 56);
        }
      }
    }

    function paintLighting(painter) {
      // warm key light from the top-left
      painter.save();
      painter.globalCompositeOperation = 'lighter';
      const key = painter.createRadialGradient(TW * 0.16, 30, 8, TW * 0.24, 84, 340);
      key.addColorStop(0, 'rgba(255,206,138,0.20)');
      key.addColorStop(0.35, 'rgba(255,180,110,0.07)');
      key.addColorStop(1, 'rgba(255,160,80,0)');
      painter.fillStyle = key;
      painter.fillRect(0, 0, TW, TH);
      painter.restore();
      // cool falloff toward the bottom-right
      const cool = painter.createLinearGradient(TW * 0.1, TH * 0.35, TW, TH);
      cool.addColorStop(0, 'rgba(0,0,0,0)');
      cool.addColorStop(1, 'rgba(1,8,12,0.28)');
      painter.fillStyle = cool;
      painter.fillRect(0, 0, TW, TH);
      // vignette
      const vg = painter.createRadialGradient(TW * 0.46, TH * 0.40, TH * 0.22, TW * 0.5, TH * 0.52, TH * 0.78);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(0.72, 'rgba(0,0,0,0.18)');
      vg.addColorStop(1, 'rgba(0,0,0,0.55)');
      painter.fillStyle = vg;
      painter.fillRect(0, 0, TW, TH);
      // recessed inner rim
      painter.save();
      painter.strokeStyle = 'rgba(0,0,0,0.30)';
      painter.lineWidth = 7;
      traceOutline(painter);
      painter.stroke();
      painter.strokeStyle = 'rgba(0,0,0,0.25)';
      painter.lineWidth = 3;
      traceOutline(painter);
      painter.stroke();
      painter.restore();
    }

    function paintApron(painter) {
      const top = TH - 36;
      const left = TW * 0.075, right = TW * 0.925;
      painter.save();
      painter.beginPath();
      painter.moveTo(left, TH);
      painter.lineTo(left, top - 2);
      painter.quadraticCurveTo(TW * 0.5, top - 22, right, top - 2);
      painter.lineTo(right, TH);
      painter.closePath();
      painter.shadowColor = 'rgba(0,0,0,0.6)';
      painter.shadowBlur = 8 * S;
      painter.shadowOffsetY = 3 * S;
      const wg = painter.createLinearGradient(0, top - 20, 0, TH);
      wg.addColorStop(0, INK.mahoganyLit);
      wg.addColorStop(0.35, INK.mahogany);
      wg.addColorStop(1, INK.mahoganyDark);
      painter.fillStyle = wg;
      painter.fill();
      painter.restore();
      // brass pinline following the apron edge
      painter.save();
      painter.beginPath();
      painter.moveTo(left + 2, top);
      painter.quadraticCurveTo(TW * 0.5, top - 19, right - 2, top);
      painter.strokeStyle = INK.brass;
      painter.lineWidth = 2;
      painter.stroke();
      painter.strokeStyle = 'rgba(241,207,122,0.65)';
      painter.lineWidth = 0.7;
      painter.stroke();
      painter.restore();
      for (let i = 0; i < 6; i++) {
        const t = i / 5;
        const x = left + 10 + t * (right - left - 20);
        const y = top - 12 + Math.sin(t * Math.PI) * -8 + 10;
        rivet(painter, x, y, 1.8);
      }
      // engraved title
      const cx = TW * 0.5, cy = TH - 15;
      painter.save();
      painter.textAlign = 'center';
      painter.textBaseline = 'middle';
      painter.font = '700 15px Impact, "Arial Narrow Bold", sans-serif';
      painter.fillStyle = 'rgba(0,0,0,0.6)';
      painter.fillText('BRINE AND BRASS', cx + 0.7, cy + 1, TW * 0.7);
      painter.fillStyle = 'rgba(201,163,90,0.85)';
      painter.fillText('BRINE AND BRASS', cx, cy, TW * 0.7);
      painter.fillStyle = 'rgba(255,232,180,0.28)';
      painter.fillText('BRINE AND BRASS', cx, cy - 0.6, TW * 0.7);
      painter.restore();
    }

    function paintFrame(painter) {
      painter.save();
      painter.lineJoin = 'round';
      traceOutline(painter);
      painter.strokeStyle = '#2a130a';
      painter.lineWidth = 11;
      painter.stroke();
      painter.strokeStyle = INK.mahoganyLit;
      painter.lineWidth = 5;
      painter.stroke();
      painter.strokeStyle = 'rgba(192,138,78,0.55)';
      painter.lineWidth = 1.2;
      painter.stroke();
      painter.strokeStyle = 'rgba(0,0,0,0.65)';
      painter.lineWidth = 1.6;
      painter.stroke();
      painter.restore();
      // cabinet corner screws
      const inset = 8;
      for (const [x, y] of [[inset, inset], [TW - inset, inset], [inset, TH - inset], [TW - inset, TH - inset]]) {
        painter.fillStyle = 'rgba(0,0,0,0.35)';
        circlePath(painter, x, y, 5);
        painter.fill();
        rivet(painter, x, y, 4.4, '#e8c98a');
      }
    }
  }

  /* ------------------------------------------------------------------ *
   *  live layer (filled in below)
   * ------------------------------------------------------------------ */

  function draw(g, view) {
    if (!g) return;
    const v = view || {};
    if (!baked) bake(1);
    const world = v.world || {};
    const shake = world.shake || { x: 0, y: 0 };
    const t = Number(v.time) || 0;
    advanceParticles(t);
    g.save();
    g.translate(Number(shake.x) || 0, Number(shake.y) || 0);
    if (baked) g.drawImage(baked, 0, 0, TW, TH);
    drawWater(g, t, !!v.reducedMotion);
    drawLamps(g, v, t);
    drawBumpers(g, world, v, t);
    drawSlings(g, world);
    drawDrops(g, world);
    drawSpinner(g, world);
    drawFlippers(g, world, t);
    // Ramps sit under a ball riding them and above a ball on the floor; the ball is
    // painted after the plunger and every other overlay so nothing can hide it.
    const onRamp = !!(world.ball && world.ball.mode === 'ramp');
    if (onRamp) drawRamps(g, world);
    drawPlunger(g, v);
    drawBall(g, world);
    if (!onRamp) drawRamps(g, world);
    drawParticles(g);
    g.restore();
  }

  // ---- live: water light (caustics, light shafts, drifting silt) -----------
  // Presentation only, clipped to the playfield and kept dim so the ball stays the
  // brightest thing below the bumpers. The caustic net is one tileable 128 px tile
  // baked on first use, scrolled in two layers through a half-resolution buffer and
  // masked brighter toward the top-left lamp. Under reduced motion the time base
  // freezes: the water stays lit but still.
  const CN = 128;
  let causticTile = null, waterBuf = null, waterMask = null;
  function offscreen(w, h) {
    try {
      if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
      if (typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
    } catch (err) { /* no canvas: skip the effect */ }
    return null;
  }
  function bakeWater() {
    const tile = offscreen(CN, CN);
    const buf = offscreen(Math.ceil(TW / 2), Math.ceil(TH / 2));
    const mask = offscreen(Math.ceil(TW / 2), Math.ceil(TH / 2));
    if (!tile || !buf || !mask) return false;
    const tg = tile.getContext('2d');
    const img = tg.createImageData(CN, CN);
    for (let y = 0; y < CN; y++) {
      const w = (y / CN) * TAU;
      for (let x = 0; x < CN; x++) {
        const u = (x / CN) * TAU;
        // integer frequencies keep the tile seamless
        const a = Math.sin(2 * u + 1.6 * Math.sin(3 * w + u)) + Math.sin(3 * w - 1.3 * Math.sin(2 * u - w)) + 0.6 * Math.sin(u + 2 * w);
        const c = Math.pow(1 - Math.abs(Math.sin(a * 1.4)), 7);
        const i = (y * CN + x) * 4;
        img.data[i] = 200; img.data[i + 1] = 255; img.data[i + 2] = 236; img.data[i + 3] = Math.round(c * 255);
      }
    }
    tg.putImageData(img, 0, 0);
    const mg = mask.getContext('2d');
    mg.scale(0.5, 0.5);
    const lg = mg.createRadialGradient(TW * 0.2, -TH * 0.05, 10, TW * 0.35, TH * 0.2, TH * 1.05);
    lg.addColorStop(0, 'rgba(0,0,0,1)');
    lg.addColorStop(0.55, 'rgba(0,0,0,0.55)');
    lg.addColorStop(1, 'rgba(0,0,0,0.06)');
    mg.fillStyle = lg;
    mg.fillRect(0, 0, TW, TH);
    causticTile = tile; waterBuf = buf; waterMask = mask;
    return true;
  }
  const SHAFTS = [
    { x: 18, w0: 22, dx: 150, w1: 64, a: 0.075, ph: 0 },
    { x: 96, w0: 14, dx: 168, w1: 46, a: 0.055, ph: 2.1 },
    { x: 178, w0: 26, dx: 140, w1: 72, a: 0.05, ph: 4.0 },
  ];
  const MOTES = 44;
  function drawWater(g, t, still) {
    if (causticTile === null && !bakeWater()) causticTile = false;
    const tt = still ? 0 : t;
    g.save();
    traceOutline(g);
    g.clip();
    if (causticTile) {
      const bg = waterBuf.getContext('2d');
      const bw = waterBuf.width, bh = waterBuf.height;
      bg.setTransform(1, 0, 0, 1, 0, 0);
      bg.globalCompositeOperation = 'source-over';
      bg.clearRect(0, 0, bw, bh);
      const pat = bg.createPattern(causticTile, 'repeat');
      const layer = (scale, ox, oy) => {
        bg.setTransform(scale, 0, 0, scale, 0, 0);
        bg.translate(((ox % CN) + CN) % CN - CN, ((oy % CN) + CN) % CN - CN);
        bg.fillStyle = pat;
        bg.fillRect(0, 0, bw / scale + CN * 2, bh / scale + CN * 2);
      };
      layer(0.46, tt * 9, tt * 5);
      bg.globalCompositeOperation = 'lighter';
      layer(0.62, -tt * 6, tt * 7.5);
      bg.setTransform(1, 0, 0, 1, 0, 0);
      bg.globalCompositeOperation = 'destination-in';
      bg.drawImage(waterMask, 0, 0);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.075;
      g.drawImage(waterBuf, 0, 0, TW, TH);
      g.globalAlpha = 1;
    }
    // light shafts from the overhead lamp, falling down-right through the water
    g.globalCompositeOperation = 'lighter';
    for (const s of SHAFTS) {
      const sway = Math.sin(tt * 0.23 + s.ph) * 10;
      const a = s.a * (0.8 + 0.2 * Math.sin(tt * 0.55 + s.ph * 1.7));
      const yb = TH * 0.86;
      const sg = g.createLinearGradient(0, -10, 0, yb);
      sg.addColorStop(0, 'rgba(190,245,232,' + a + ')');
      sg.addColorStop(0.6, 'rgba(160,230,220,' + a * 0.4 + ')');
      sg.addColorStop(1, 'rgba(140,220,210,0)');
      g.beginPath();
      g.moveTo(s.x, -10);
      g.lineTo(s.x + s.w0, -10);
      g.lineTo(s.x + s.dx + s.w1 + sway, yb);
      g.lineTo(s.x + s.dx + sway, yb);
      g.closePath();
      g.fillStyle = sg;
      g.fill();
    }
    // marine snow: slow sinking silt motes, deterministic per index
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#d8f2ea';
    for (let i = 0; i < MOTES; i++) {
      const sp = 3 + rnd(i, 11) * 7;
      const y = ((rnd(i, 7) * (TH + 20) + tt * sp) % (TH + 20)) - 10;
      const x = rnd(i, 3) * TW + Math.sin(tt * 0.35 + i * 1.7) * 5;
      const glint = Math.sin(tt * 1.3 + i * 2.1) > 0.985 ? 0.35 : 0;
      g.globalAlpha = 0.08 + rnd(i, 17) * 0.16 + glint;
      circlePath(g, x, y, 0.5 + rnd(i, 13) * 0.9);
      g.fill();
    }
    g.restore();
  }

  // ---- live: lamps + lane labels -------------------------------------------
  function drawLamps(g, v, t) {
    const lights = T.lights || [];
    const states = v.lights || {};
    const dim = v.tilted ? 0.14 : 1;
    const chase = clamp(Number(v.chase) || 0, 0, 1);
    for (let i = 0; i < lights.length; i++) {
      const L = lights[i];
      if (!Number.isFinite(L.x) || !Number.isFinite(L.y)) continue;
      const st = states[L.id] || 'off';
      let on = 0;
      if (st === 'on') on = 1;
      else if (st === 'blink') on = v.reducedMotion ? 0.65 : ((t * 2.5) % 1) < 0.5 ? 1 : 0;
      else if (st === 'fast') on = v.reducedMotion ? 1 : ((t * 8) % 1) < 0.5 ? 1 : 0;
      if (chase > 0 && !v.reducedMotion) {
        const ph = (((t * 5 - i * 0.32) % 3) + 3) % 3;
        if (ph < 0.9) on = Math.max(on, chase);
      }
      on *= dim;
      if (on > 0.002) drawLampOn(g, L, on, !v.reducedMotion && (st === 'blink' || st === 'fast'));
    }

    const labels = v.labels || {};
    for (const id of ['laneA', 'laneB', 'laneC']) {
      const text = labels[id];
      if (!text) continue;
      const L = (lights.find((x) => x.id === id)) || (T.rollovers || []).find((x) => x.id === id);
      if (!L) continue;
      const lr = L.r || 8;
      const st = states[id] || 'off';
      const hot = !v.tilted && (st === 'on' || st === 'blink' || st === 'fast');
      const label = String(text).toUpperCase();
      g.save();
      g.font = '700 9.5px Impact, "Arial Narrow Bold", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      // dark backing plate: the label stays legible over lamp bloom and caustics
      const tw = Math.min(31, g.measureText(label).width) + 5;
      const ly = L.y - lr - 9;
      g.fillStyle = 'rgba(10,8,5,0.72)';
      g.beginPath();
      if (g.roundRect) g.roundRect(L.x - tw / 2, ly - 6, tw, 12, 3); else g.rect(L.x - tw / 2, ly - 6, tw, 12);
      g.fill();
      if (hot) { g.strokeStyle = 'rgba(255,181,52,0.7)'; g.lineWidth = 0.8; g.stroke(); }
      g.fillStyle = hot ? '#ffd27a' : 'rgba(233,215,170,0.88)';
      g.fillText(label, L.x, ly + 0.5, 31);
      g.restore();
    }
  }

  function drawLampOn(g, L, on, blinking) {
    const r = Math.max(2, L.r || 6);
    const rgb = LAMP_RGB[L.color] || LAMP_RGB.amber;
    const col = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',';
    g.save();
    lampPath(g, L, L.x, L.y, r);
    const lens = g.createRadialGradient(L.x - r * 0.25, L.y - r * 0.3, 0.4, L.x, L.y, r);
    lens.addColorStop(0, 'rgba(255,255,232,' + 0.95 * on + ')');
    lens.addColorStop(0.35, col + 0.88 * on + ')');
    lens.addColorStop(1, col + 0.4 * on + ')');
    g.fillStyle = lens;
    g.fill();
    g.globalCompositeOperation = 'lighter';
    const gr = r * (blinking ? 4.2 : 3.4) * (0.7 + on * 0.4);
    const bloom = g.createRadialGradient(L.x, L.y, r * 0.25, L.x, L.y, gr);
    bloom.addColorStop(0, col + 0.55 * on + ')');
    bloom.addColorStop(0.45, col + 0.2 * on + ')');
    bloom.addColorStop(1, col + '0)');
    circlePath(g, L.x, L.y, gr);
    g.fillStyle = bloom;
    g.fill();
    g.restore();
  }

  // ---- live: pop bumper caps ------------------------------------------------
  function drawBumpers(g, world, v, t) {
    const flash = world.flash || {};
    const states = v.lights || {};
    for (const bp of T.bumpers || []) {
      if (!Number.isFinite(bp.x) || !Number.isFinite(bp.y)) continue;
      const x = bp.x, y = bp.y, r = bp.r || 17;
      let lit = 0;
      const st = states[bp.id];
      if (st === 'on') lit = 1;
      else if (st === 'blink') lit = v.reducedMotion ? 0.65 : ((t * 2.5) % 1) < 0.5 ? 1 : 0;
      else if (st === 'fast') lit = v.reducedMotion ? 1 : ((t * 8) % 1) < 0.5 ? 1 : 0;
      if (v.tilted) lit *= 0.14;
      const f = Math.max(clamp((flash[bp.id] || 0) / 0.12, 0, 1), lit * 0.85);
      const hit = clamp((flash[bp.id] || 0) / 0.12, 0, 1);
      // recoil: the cap kicks outward on a hit and settles as the flash decays
      const capR = r * 0.92 * (1 + 0.075 * hit);
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.55)';
      g.shadowBlur = 4;
      g.shadowOffsetX = 2;
      g.shadowOffsetY = 3;
      circlePath(g, x, y, capR);
      const cg = g.createRadialGradient(x - r * 0.3 - f * 3, y - r * 0.4 - f * 3, 1, x, y, capR);
      if (f > 0.02) {
        cg.addColorStop(0, 'rgba(255,250,220,0.98)');
        cg.addColorStop(0.45, 'rgba(255,205,110,0.92)');
        cg.addColorStop(1, 'rgba(150,98,24,0.95)');
      } else {
        cg.addColorStop(0, INK.brassHi);
        cg.addColorStop(0.45, INK.brass);
        cg.addColorStop(1, INK.brassDark);
      }
      g.fillStyle = cg;
      g.fill();
      g.restore();
      g.strokeStyle = 'rgba(60,36,6,0.8)';
      g.lineWidth = 1.4;
      circlePath(g, x, y, capR);
      g.stroke();
      g.strokeStyle = 'rgba(255,236,180,0.5)';
      g.lineWidth = 0.8;
      g.beginPath();
      g.arc(x, y, capR - 1.6, Math.PI * 1.05, Math.PI * 1.75);
      g.stroke();
      circlePath(g, x, y, 2.2);
      g.fillStyle = '#3c2808';
      g.fill();
      circlePath(g, x - 0.5, y - 0.6, 1);
      g.fillStyle = 'rgba(255,240,200,0.7)';
      g.fill();
      // impact frame: a hard white ring for the first ~2 frames of a hit
      if (hit > 0.72 && !v.reducedMotion) {
        g.strokeStyle = 'rgba(255,255,255,' + (hit - 0.72) * 3 + ')';
        g.lineWidth = 1.6;
        circlePath(g, x, y, capR + 1.8);
        g.stroke();
      }
      if (f > 0.02) {
        g.save();
        g.globalCompositeOperation = 'lighter';
        const gr = r * 1.9;
        const bloom = g.createRadialGradient(x, y, capR * 0.4, x, y, gr);
        bloom.addColorStop(0, 'rgba(255,215,120,' + 0.5 * f + ')');
        bloom.addColorStop(1, 'rgba(255,180,60,0)');
        circlePath(g, x, y, gr);
        g.fillStyle = bloom;
        g.fill();
        g.restore();
      }
    }
  }

  // ---- live: slingshot flash ----------------------------------------------
  function drawSlings(g, world) {
    const flash = world.flash || {};
    for (const sl of T.slings || []) {
      const f = clamp((flash[sl.id] || 0) / 0.12, 0, 1);
      if (f <= 0.02) continue;
      const G = slingGeom(sl);
      const tri = [G.a, G.b, G.third];
      const band = G.bandW;

      // plastic lamp glow, confined to the triangle
      g.save();
      g.globalCompositeOperation = 'lighter';
      polyPath(g, tri);
      g.clip();
      const gr = g.createRadialGradient(G.cx, G.cy, 2, G.cx, G.cy, 56);
      gr.addColorStop(0, 'rgba(255,238,180,' + 0.55 * f + ')');
      gr.addColorStop(0.7, 'rgba(255,190,70,' + 0.18 * f + ')');
      gr.addColorStop(1, 'rgba(255,170,50,0)');
      g.fillStyle = gr;
      g.fillRect(G.cx - 60, G.cy - 60, 120, 120);
      g.restore();

      // the rubber band snaps toward the playfield on a hit
      const push = 2 * f;
      const a2 = [G.a[0] + G.nx * push, G.a[1] + G.ny * push];
      const b2 = [G.b[0] + G.nx * push, G.b[1] + G.ny * push];
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.35)';
      g.shadowBlur = 3;
      g.shadowOffsetX = 1;
      g.shadowOffsetY = 2;
      capsule(g, a2, b2, band + 2, 'rgba(0,0,0,0.4)');
      g.restore();
      capsule(g, a2, b2, band, '#f4eedf');
      capsule(g, a2, b2, Math.max(1, band * 0.32), '#fffdf4');
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.55 * f;
      capsule(g, a2, b2, band + 3, '#ffe6a8');
      g.restore();
    }
  }

  // ---- live: drop targets --------------------------------------------------
  function drawDrops(g, world) {
    const flash = world.flash || {};
    const states = world.drops || {};
    for (const d of T.drops || []) {
      const a = pt(d.a), b = pt(d.b), r = Math.max(2, d.r || 3);
      const down = !!states[d.id];
      const f = clamp((flash[d.id] || 0) / 0.12, 0, 1);
      if (down) {
        capsule(g, a, b, r * 2.3, 'rgba(2,8,10,0.9)');
        capsule(g, a, b, r * 2, '#050d10');
        g.save();
        g.globalAlpha = 0.55;
        capsule(g, a, b, 0.9, 'rgba(184,134,43,0.35)');
        g.restore();
        if (f > 0.02) {
          g.save();
          g.globalCompositeOperation = 'lighter';
          g.globalAlpha = f * 0.5;
          capsule(g, a, b, r * 2.6, '#ffb534');
          g.restore();
        }
        continue;
      }
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.55)';
      g.shadowBlur = 5;
      g.shadowOffsetX = 3;
      g.shadowOffsetY = 4;
      capsule(g, a, b, r * 2.3, '#2a130a');
      g.restore();
      capsule(g, a, b, r * 2.1, INK.brassDark);
      capsule(g, a, b, r * 1.7, INK.brass);
      const n = upLeftNormal(a, b);
      const off = [n[0] * r * 0.35, n[1] * r * 0.35];
      capsule(g, [a[0] + off[0], a[1] + off[1]], [b[0] + off[0], b[1] + off[1]], Math.max(1, r * 0.85), '#e2b45a');
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const dl = Math.hypot(dx, dy) || 1;
      g.strokeStyle = 'rgba(90,30,18,0.65)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(mx + (dy / dl) * r, my - (dx / dl) * r);
      g.lineTo(mx - (dy / dl) * r, my + (dx / dl) * r);
      g.stroke();
      if (f > 0.02) {
        g.save();
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = f * 0.7;
        capsule(g, a, b, r * 2.4, '#ffd98a');
        g.restore();
      }
    }
  }

  // ---- live: winch spinner ------------------------------------------------
  function drawSpinner(g, world) {
    const sp = (T.spinners || []).find((s) => s.id === 'winch') || (T.spinners || [])[0];
    if (!sp || !sp.a || !sp.b) return;
    const a = pt(sp.a), b = pt(sp.b);
    const spin = (world.spinners && world.spinners.winch) || {};
    const ang = Number(spin.angle) || 0;
    const rate = Number(spin.rate) || 0;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const half = 1.6 + Math.abs(Math.cos(ang)) * 7.2;
    const quad = [
      [a[0] + nx * half, a[1] + ny * half],
      [b[0] + nx * half, b[1] + ny * half],
      [b[0] - nx * half, b[1] - ny * half],
      [a[0] - nx * half, a[1] - ny * half],
    ];
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.5)';
    g.shadowBlur = 4;
    g.shadowOffsetX = 2;
    g.shadowOffsetY = 3;
    polyPath(g, quad);
    const bg = g.createLinearGradient(a[0] - nx * half, a[1] - ny * half, a[0] + nx * half, a[1] + ny * half);
    bg.addColorStop(0, '#6b4a12');
    bg.addColorStop(0.45, '#d9a03c');
    bg.addColorStop(0.65, INK.brassHi);
    bg.addColorStop(1, '#8a6318');
    g.fillStyle = bg;
    g.fill();
    g.restore();
    g.strokeStyle = 'rgba(40,24,4,0.8)';
    g.lineWidth = 1;
    polyPath(g, quad);
    g.stroke();
    if (Math.abs(rate) > 2) {
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = Math.min(0.5, Math.abs(rate) * 0.02);
      g.strokeStyle = '#ffe6a8';
      g.lineWidth = 1;
      for (let i = -2; i <= 2; i++) {
        const oy = i * 2;
        g.beginPath();
        g.moveTo(a[0] + nx * oy, a[1] + ny * oy);
        g.lineTo(b[0] + nx * oy, b[1] + ny * oy);
        g.stroke();
      }
      g.restore();
    }
    for (const p of [a, b]) {
      circlePath(g, p[0], p[1], 3.2);
      g.fillStyle = INK.brassDark;
      g.fill();
      circlePath(g, p[0], p[1], 1.7);
      g.fillStyle = INK.brassHi;
      g.fill();
    }
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    circlePath(g, mx, my, 1.5);
    g.fillStyle = '#2a1a06';
    g.fill();
  }

  // ---- live: flippers -----------------------------------------------------
  // Rendered flipper pose (presentation only; physics keeps its linear sweep, which the shot
  // sweep pins). On arriving at the stop the drawn blade overshoots a few degrees and settles
  // like a solenoid hitting its stop, and a fast swing leaves a faint smear fan behind it.
  const flipVis = {};
  function drawFlippers(g, world, t) {
    const flash = world.flash || {};
    for (const f of T.flippers || []) {
      if (!f || !f.pivot) continue;
      const st = (world.flippers && world.flippers[f.id]) || {};
      const phys = Number.isFinite(st.angle) ? st.angle : (Number(f.restAngle) || 0);
      const p = pt(f.pivot);
      const len = f.len || 56;
      const r0 = f.r0 || 8, r1 = f.r1 || 5;
      const inset = Math.min(2.2, r1 * 0.5);
      const fh = clamp((flash[f.id] || 0) / 0.12, 0, 1);
      let vs = flipVis[f.id];
      if (!vs) vs = flipVis[f.id] = { prev: phys, at: -1, amp: 0 };
      const dir = Math.sign((Number(f.upAngle) || 0) - (Number(f.restAngle) || 0)) || 1;
      const prev = vs.prev;
      if (Math.abs(phys - prev) > 1e-4) {
        if (Math.abs(phys - f.upAngle) < 1e-4) { vs.at = t; vs.amp = 0.085 * dir; }
        else if (Math.abs(phys - f.restAngle) < 1e-4) { vs.at = t; vs.amp = -0.04 * dir; }
      }
      vs.prev = phys;
      let off = 0;
      if (vs.at >= 0) {
        const e = t - vs.at;
        if (e < 0 || e > 0.16) vs.at = -1;
        else off = vs.amp * Math.exp(-e / 0.04) * Math.cos((e * TAU) / 0.1);
      }
      const ang = phys + off;

      // swing smear: a faint fan between the last drawn angle and this one
      if (Math.abs(phys - prev) > 0.06) {
        g.save();
        g.translate(p[0], p[1]);
        g.globalCompositeOperation = 'lighter';
        const rr = len + r1;
        g.beginPath();
        g.moveTo(0, 0);
        g.arc(0, 0, rr, prev, ang, ang < prev);
        g.closePath();
        const sm = g.createRadialGradient(0, 0, r0, 0, 0, rr);
        sm.addColorStop(0, 'rgba(255,236,200,0)');
        sm.addColorStop(0.65, 'rgba(255,236,200,0.08)');
        sm.addColorStop(1, 'rgba(255,236,200,0.2)');
        g.fillStyle = sm;
        g.fill();
        g.restore();
      }

      // soft contact shadow, down-right
      g.save();
      g.translate(p[0] + 2.6, p[1] + 3.4);
      g.rotate(ang);
      flipperPath(g, len, r0, r1);
      g.shadowColor = 'rgba(0,0,0,0.45)';
      g.shadowBlur = 5;
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fill();
      g.restore();

      g.save();
      g.translate(p[0], p[1]);
      g.rotate(ang);

      // faint warm lift: the flippers are the brightest parts at the bottom
      g.save();
      g.globalCompositeOperation = 'lighter';
      flipperPath(g, len + 2, r0 + 4, r1 + 4);
      const halo = g.createLinearGradient(0, 0, len, 0);
      halo.addColorStop(0, 'rgba(255,214,140,0.05)');
      halo.addColorStop(0.55, 'rgba(255,214,140,0.09)');
      halo.addColorStop(1, 'rgba(255,214,140,0.03)');
      g.fillStyle = halo;
      g.fill();
      g.restore();

      // cream rubber outer band at the exact physics taper
      flipperPath(g, len, r0, r1);
      const cream = g.createLinearGradient(0, -r0, 0, r0);
      cream.addColorStop(0, '#fffaf0');
      cream.addColorStop(0.55, '#efe8d7');
      cream.addColorStop(1, '#b9b1a0');
      g.fillStyle = cream;
      g.fill();
      g.strokeStyle = 'rgba(60,50,36,0.65)';
      g.lineWidth = 0.8;
      g.stroke();

      // brass / red-lacquer core, inset 2 px so the cream band shows
      flipperPath(g, len, Math.max(1.5, r0 - inset), Math.max(1.5, r1 - inset));
      const core = g.createLinearGradient(0, -r0, 0, r0);
      core.addColorStop(0, '#f1cf7a');
      core.addColorStop(0.3, '#b8862b');
      core.addColorStop(0.55, '#7c1f16');
      core.addColorStop(0.85, '#3a100b');
      core.addColorStop(1, '#9a3224');
      g.fillStyle = core;
      g.fill();
      g.strokeStyle = 'rgba(50,28,6,0.8)';
      g.lineWidth = 0.8;
      g.stroke();

      // cream edge highlight and a brass inlay near the tip
      g.strokeStyle = 'rgba(255,255,250,0.85)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(2, -r0 + 1);
      g.quadraticCurveTo(len * 0.5, -((r0 + r1) / 2) + 1, len - 2, -r1 + 1);
      g.stroke();
      g.strokeStyle = 'rgba(241,207,122,0.7)';
      g.lineWidth = 0.8;
      g.beginPath();
      g.arc(len, 0, Math.max(1.2, r1 - inset * 0.6), -Math.PI * 0.55, Math.PI * 0.55);
      g.stroke();

      // pivot cap: brass screw
      circlePath(g, 0, 0, r0 * 0.8);
      const pg = g.createRadialGradient(-r0 * 0.25, -r0 * 0.3, 0.5, 0, 0, r0 * 0.85);
      pg.addColorStop(0, '#ffe9b0');
      pg.addColorStop(0.55, '#c79a3a');
      pg.addColorStop(1, '#5e3f0e');
      g.fillStyle = pg;
      g.fill();
      g.strokeStyle = 'rgba(20,10,2,0.65)';
      g.lineWidth = 1;
      g.stroke();
      g.strokeStyle = 'rgba(40,22,4,0.9)';
      g.lineWidth = 1.3;
      g.beginPath();
      g.moveTo(-r0 * 0.34, 0);
      g.lineTo(r0 * 0.34, 0);
      g.stroke();
      circlePath(g, 0, 0, 1.3);
      g.fillStyle = 'rgba(255,236,180,0.8)';
      g.fill();

      if (fh > 0.02) {
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = fh * 0.28;
        flipperPath(g, len, r0, r1);
        g.fillStyle = '#ffcf72';
        g.fill();
      }
      g.restore();
    }
  }

  // ---- live: raised ramp guides ------------------------------------------
  function offsetPolyline(path, d) {
    const out = [];
    for (let i = 0; i < path.length; i++) {
      const p = pt(path[i]);
      const a = pt(path[Math.max(0, i - 1)]);
      const b = pt(path[Math.min(path.length - 1, i + 1)]);
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      out.push([p[0] - (dy / l) * d, p[1] + (dx / l) * d]);
    }
    return out;
  }

  function strokePolyline(g, path) {
    g.beginPath();
    for (let i = 0; i < path.length; i++) {
      const p = pt(path[i]);
      if (i === 0) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]);
    }
    g.stroke();
  }

  function drawRamps(g, world) {
    const ballOnRamp = !!(world.ball && world.ball.mode === 'ramp');
    for (const rp of T.ramps || []) {
      const path = rp.path || [];
      if (path.length < 2) continue;
      g.save();
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.save();
      g.translate(3, 5);
      g.strokeStyle = 'rgba(0,0,0,' + (ballOnRamp ? 0.16 : 0.3) + ')';
      g.lineWidth = 13;
      strokePolyline(g, path);
      g.restore();
      g.strokeStyle = 'rgba(168,226,214,0.16)';
      g.lineWidth = 13;
      strokePolyline(g, path);
      const left = offsetPolyline(path, 6.4);
      const right = offsetPolyline(path, -6.4);
      g.strokeStyle = 'rgba(230,250,244,0.34)';
      g.lineWidth = 1.3;
      strokePolyline(g, left);
      strokePolyline(g, right);
      g.strokeStyle = 'rgba(184,134,43,0.55)';
      g.lineWidth = 0.8;
      strokePolyline(g, left);
      strokePolyline(g, right);
      g.strokeStyle = 'rgba(255,255,255,0.10)';
      g.lineWidth = 2.4;
      strokePolyline(g, path);
      g.restore();
    }
  }

  // ---- live: ball ---------------------------------------------------------
  // Speed trail (presentation only): the last few drawn ball positions, tapered and additive,
  // visible only for fast balls. Reset when the ball leaves play or jumps (serve, sink).
  const TRAIL_N = 7;
  const trail = [];
  for (let i = 0; i < TRAIL_N; i++) trail.push({ x: 0, y: 0 });
  let trailLen = 0, trailHead = 0;
  function drawTrail(g, x, y, r, ball, live) {
    const last = trailLen ? trail[(trailHead + TRAIL_N - 1) % TRAIL_N] : null;
    if (!live || (last && Math.hypot(x - last.x, y - last.y) > 90)) trailLen = 0;
    if (!live) return;
    const slot = trail[trailHead];
    slot.x = x; slot.y = y;
    trailHead = (trailHead + 1) % TRAIL_N;
    if (trailLen < TRAIL_N) trailLen++;
    const k = clamp((Math.hypot(Number(ball.vx) || 0, Number(ball.vy) || 0) - 450) / 1500, 0, 1);
    if (k <= 0 || trailLen < 3) return;
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    const start = (trailHead + TRAIL_N - trailLen) % TRAIL_N;
    for (let i = 1; i < trailLen; i++) {
      const a = trail[(start + i - 1) % TRAIL_N], b = trail[(start + i) % TRAIL_N];
      const s = i / trailLen;
      g.strokeStyle = 'rgba(190,218,228,' + 0.24 * k * s + ')';
      g.lineWidth = r * 2 * (0.3 + 0.6 * s);
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
    }
    g.restore();
  }

  function drawBall(g, world) {
    const ball = world.ball;
    if (!ball) return;
    if (ball.mode === 'none' || ball.mode === 'drained') return;
    const r = Math.max(2, Number(ball.r) || Number(T.ballR) || 7);
    let x = Number(ball.x), y = Number(ball.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const held = ball.mode === 'held';
    const onRamp = ball.mode === 'ramp';
    if (held) {
      const sink = (T.sinks || []).find((s) => s.id === ball.holdId) || (T.sinks || [])[0];
      if (sink) { x = sink.x; y = sink.y; }
    }
    const offX = onRamp ? r * 2.1 : r * 0.85;
    const offY = onRamp ? r * 2.5 : r * 1.05;
    const shR = onRamp ? r * 1.5 : r * 1.25;
    g.save();
    g.globalAlpha = held ? 0.2 : onRamp ? 0.2 : 0.42;
    g.translate(x + offX, y + offY);
    g.scale(1, 0.62);
    const sh = g.createRadialGradient(0, 0, shR * 0.2, 0, 0, shR);
    sh.addColorStop(0, 'rgba(0,0,0,0.75)');
    sh.addColorStop(1, 'rgba(0,0,0,0)');
    circlePath(g, 0, 0, shR);
    g.fillStyle = sh;
    g.fill();
    g.restore();
    drawTrail(g, x, y, r, ball, ball.mode === 'live' || onRamp);

    g.save();
    if (held) g.globalAlpha = 0.55;
    const cg = g.createRadialGradient(x - r * 0.36, y - r * 0.42, r * 0.12, x + r * 0.1, y + r * 0.12, r * 1.08);
    cg.addColorStop(0, '#ffffff');
    cg.addColorStop(0.18, '#f2f6f8');
    cg.addColorStop(0.45, '#cfd8dc');
    cg.addColorStop(0.7, '#7f8d94');
    cg.addColorStop(0.92, '#3c474d');
    cg.addColorStop(1, '#222b2f');
    circlePath(g, x, y, r);
    g.fillStyle = cg;
    g.fill();
    g.strokeStyle = 'rgba(8,14,16,0.7)';
    g.lineWidth = 0.9;
    g.stroke();
    circlePath(g, x - r * 0.34, y - r * 0.4, r * 0.2);
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.fill();
    g.beginPath();
    g.arc(x, y, r * 0.82, Math.PI * 1.02, Math.PI * 1.5);
    g.strokeStyle = 'rgba(255,255,255,0.3)';
    g.lineWidth = 1;
    g.stroke();
    if (held) {
      // the bell collar closes over a held ball
      g.globalAlpha = 0.9;
      g.strokeStyle = INK.brass;
      g.lineWidth = 2.2;
      circlePath(g, x, y, r + 3.4);
      g.stroke();
      g.strokeStyle = 'rgba(255,230,170,0.65)';
      g.lineWidth = 0.8;
      g.beginPath();
      g.arc(x, y, r + 4.8, Math.PI * 1.05, Math.PI * 1.55);
      g.stroke();
    }
    g.restore();
  }

  // ---- live: plunger ------------------------------------------------------
  function drawPlunger(g, v) {
    const pl = T.plunger;
    if (!pl) return;
    const charge = clamp(Number(v.plungerCharge) || 0, 0, 1);
    const cx = ((Number(pl.laneX0) || TW - 40) + (Number(pl.laneX1) || TW - 12)) / 2;
    const base = Number(pl.restY) || TH - 40;
    const knobY = Math.min(TH - 10, base + 18 + charge * 26);
    g.save();
    g.strokeStyle = '#8d979c';
    g.lineWidth = 3;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx, knobY - 6);
    g.lineTo(cx, base - 2);
    g.stroke();
    g.strokeStyle = 'rgba(201,163,90,0.8)';
    g.lineWidth = 1.4;
    for (let i = 0; i < 5; i++) {
      const yy = knobY - 8 - i * 3.4;
      g.beginPath();
      g.moveTo(cx - 6, yy);
      g.lineTo(cx + 6, yy - 1.8);
      g.stroke();
    }
    g.shadowColor = 'rgba(0,0,0,0.5)';
    g.shadowBlur = 4;
    g.shadowOffsetX = 2;
    g.shadowOffsetY = 3;
    circlePath(g, cx, knobY, 9);
    const kg = g.createRadialGradient(cx - 3, knobY - 3.5, 1, cx, knobY, 9.5);
    kg.addColorStop(0, '#ffe9b0');
    kg.addColorStop(0.5, INK.brass);
    kg.addColorStop(1, '#5e3f0e');
    g.fillStyle = kg;
    g.fill();
    g.shadowColor = 'transparent';
    g.strokeStyle = 'rgba(60,36,6,0.6)';
    g.lineWidth = 0.8;
    for (let i = -2; i <= 2; i++) {
      g.beginPath();
      g.moveTo(cx - 5, knobY + i * 2.4);
      g.lineTo(cx + 5, knobY + i * 2.4);
      g.stroke();
    }
    if (charge > 0.35) {
      g.globalCompositeOperation = 'lighter';
      const gr = g.createRadialGradient(cx, knobY, 2, cx, knobY, 22);
      gr.addColorStop(0, 'rgba(255,200,110,' + 0.35 * charge + ')');
      gr.addColorStop(1, 'rgba(255,180,60,0)');
      circlePath(g, cx, knobY, 22);
      g.fillStyle = gr;
      g.fill();
    }
    g.restore();
  }

  // ---- live: particles ----------------------------------------------------
  function drawParticles(g) {
    if (!particles.length) return;
    g.save();
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const a = clamp(p.life / p.max, 0, 1);
      const size = Math.max(0.4, p.size * (0.4 + a * 0.6));
      g.globalCompositeOperation = p.glow ? 'lighter' : 'source-over';
      g.globalAlpha = a;
      circlePath(g, p.x, p.y, size);
      g.fillStyle = p.color;
      g.fill();
    }
    g.restore();
  }

  function advanceParticles(t) {
    if (lastTime === null) lastTime = t;
    let dt = t - lastTime;
    lastTime = t;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.05) dt = 0.05;
    if (!particles.length) return;
    let w = 0;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy += p.gravity * dt;
      const damp = Math.max(0, 1 - p.drag * dt);
      p.vx *= damp;
      p.vy *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      particles[w++] = p;
    }
    particles.length = w;
  }

  function fx(kind, x, y) {
    const cfg = FX_KINDS[kind] || FX_KINDS.spark;
    const n = cfg.count;
    const px = Number(x) || TW * 0.5;
    const py = Number(y) || TH * 0.5;
    for (let i = 0; i < n; i++) {
      if (particles.length >= MAX_PARTICLES) particles.shift();
      const a = Math.random() * Math.PI * 2;
      const sp = cfg.speed * (0.35 + Math.random() * 0.85);
      particles.push({
        x: px, y: py,
        vx: Math.cos(a) * sp + (cfg.vx || 0),
        vy: Math.sin(a) * sp + (cfg.vy || 0),
        life: cfg.life * (0.65 + Math.random() * 0.6),
        max: cfg.life,
        size: cfg.size * (0.6 + Math.random() * 0.8),
        color: cfg.colors[(Math.random() * cfg.colors.length) | 0],
        gravity: cfg.gravity,
        drag: cfg.drag,
        glow: cfg.glow,
      });
    }
    return particles.length;
  }

  return { bake, draw, fx };
}

const FX_KINDS = {
  spark: { count: 9, speed: 150, life: 0.45, size: 2.2, colors: ['#f1cf7a', '#ffb534', '#b8862b'], gravity: 220, drag: 1.6, glow: true },
  bumper: { count: 16, speed: 210, life: 0.5, size: 2.6, colors: ['#ffe6a8', '#ffb534', '#d9a03c'], gravity: 260, drag: 2.2, glow: true },
  sling: { count: 12, speed: 175, life: 0.38, size: 2.1, colors: ['#fff6e2', '#ffd98a', '#b8862b'], gravity: 240, drag: 2.4, glow: true },
  drop: { count: 13, speed: 150, life: 0.55, size: 2.4, colors: ['#f1cf7a', '#b8862b', '#6b4a12'], gravity: 340, drag: 1.2, glow: false },
  splash: { count: 18, speed: 120, life: 0.75, size: 2.4, colors: ['#bfeee0', '#3fe0b0', '#9fd8d0'], gravity: 170, drag: 1.8, glow: true },
  drain: { count: 12, speed: 90, life: 0.9, size: 2.2, colors: ['#3fe0b0', '#1c6b64', '#9fd8d0'], gravity: -40, drag: 1.1, glow: false },
  rankUp: { count: 42, speed: 230, life: 1.0, size: 2.8, colors: ['#ffe6a8', '#ffb534', '#f1cf7a'], gravity: 60, drag: 1.5, vy: -60, glow: true },
  launch: { count: 12, speed: 150, life: 0.55, size: 2.0, colors: ['#e8f6ff', '#bfeee0', '#ffffff'], gravity: -40, drag: 1.9, vy: -80, glow: true },
};
