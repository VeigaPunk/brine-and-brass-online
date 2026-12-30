// Brine and Brass — score panel, side strip, dot-matrix text and score popups.
// Draws in stage coordinates (960 x 540). No DOM access at import time.

export const STAGE = { w: 960, h: 540 };
export const TABLE_X = 70;
export const PANEL = { x: 506, y: 0, w: 446, h: 540 };

// ---------- 5x7 dot-matrix font ----------
const F = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14],
  D: [28, 18, 17, 17, 17, 18, 28], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31],
  3: [31, 2, 4, 2, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14],
  6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14],
  9: [14, 17, 17, 15, 1, 2, 12], ' ': [0, 0, 0, 0, 0, 0, 0], ':': [0, 12, 12, 0, 12, 12, 0],
  '/': [1, 1, 2, 4, 8, 16, 16], '!': [4, 4, 4, 4, 4, 0, 4], '-': [0, 0, 0, 31, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 12, 12], ',': [0, 0, 0, 0, 12, 4, 8], '+': [0, 4, 4, 31, 4, 4, 0],
  "'": [4, 4, 8, 0, 0, 0, 0], '?': [14, 17, 1, 2, 4, 0, 4], '&': [12, 18, 20, 8, 21, 18, 13],
  '%': [24, 25, 2, 4, 8, 19, 3], '>': [8, 4, 2, 1, 2, 4, 8], '<': [2, 4, 8, 16, 8, 4, 2],
  '(': [2, 4, 8, 8, 8, 4, 2], ')': [8, 4, 2, 2, 2, 4, 8], '=': [0, 0, 31, 0, 31, 0, 0],
};

const dotCache = new Map();
function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}

// Renders `text` as lit dots over an unlit dot grid of `cols` characters; cached per (text, size, colour).
export function dotText(g, text, x, y, opts = {}) {
  const { dot = 3, gap = 1, cols = text.length, on = '#ffb534', off = 'rgba(255,140,30,0.10)', scale = 1, align = 'left' } = opts;
  const px = Math.max(1, Math.round(scale));
  const key = `${text}|${dot}|${gap}|${cols}|${on}|${off}|${px}`;
  let c = dotCache.get(key);
  const cw = (dot + gap) * 6, w = cols * cw, h = (dot + gap) * 7;
  if (c) {
    dotCache.delete(key);
    dotCache.set(key, c);
  } else {
    while (dotCache.size >= 64) dotCache.delete(dotCache.keys().next().value);
    c = makeCanvas(Math.ceil(w * px), Math.ceil(h * px));
    const cg = c.getContext('2d');
    cg.scale(px, px);
    const t = text.toUpperCase();
    for (let i = 0; i < cols; i++) {
      const glyph = F[t[i]] ?? F[' '];
      for (let r = 0; r < 7; r++) for (let k = 0; k < 5; k++) {
        const lit = (glyph[r] >> (4 - k)) & 1;
        if (!lit && !off) continue;
        cg.fillStyle = lit ? on : off;
        cg.fillRect(i * cw + k * (dot + gap), r * (dot + gap), dot, dot);
      }
    }
    dotCache.set(key, c);
  }
  const dx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
  g.drawImage(c, dx, y, w, h);
  return w;
}
export const dotWidth = (cols, dot = 3, gap = 1) => cols * (dot + gap) * 6;

export const fmt = n => Math.floor(n).toLocaleString('en-US');

// ---------- static panel art (baked per pixel scale) ----------
let panelBake = null, panelBakeScale = 0;
function bakePanel(px) {
  const c = makeCanvas(Math.ceil(PANEL.w * px), Math.ceil(PANEL.h * px));
  const g = c.getContext('2d');
  g.scale(px, px);
  // cabinet wood
  const wood = g.createLinearGradient(0, 0, PANEL.w, 0);
  wood.addColorStop(0, '#2a140a'); wood.addColorStop(0.5, '#3a1d0f'); wood.addColorStop(1, '#22100a');
  g.fillStyle = wood; g.fillRect(0, 0, PANEL.w, PANEL.h);
  g.globalAlpha = 0.08; g.strokeStyle = '#000';
  for (let y = 3; y < PANEL.h; y += 7) { g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(140, y + 4, 300, y - 4, PANEL.w, y + 2); g.stroke(); }
  g.globalAlpha = 1;
  // brass frame
  const frame = (x, y, w, h, r = 8) => {
    g.save();
    g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 8; g.shadowOffsetX = 3; g.shadowOffsetY = 4;
    const br = g.createLinearGradient(x, y, x + w, y + h);
    br.addColorStop(0, '#f1cf7a'); br.addColorStop(0.35, '#b8862b'); br.addColorStop(1, '#6b4a12');
    g.fillStyle = br; roundRect(g, x, y, w, h, r); g.fill();
    g.restore();
    g.fillStyle = '#120c07'; roundRect(g, x + 4, y + 4, w - 8, h - 8, r - 3); g.fill();
    g.fillStyle = 'rgba(255,230,160,.85)';
    for (const [rx, ry] of [[x + 9, y + 9], [x + w - 9, y + 9], [x + 9, y + h - 9], [x + w - 9, y + h - 9]]) {
      g.beginPath(); g.arc(rx, ry, 2.2, 0, Math.PI * 2); g.fill();
    }
  };
  // nameplate
  frame(10, 10, PANEL.w - 20, 58, 10);
  g.save();
  g.font = '700 30px Impact, "Arial Narrow Bold", "Arial Black", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const tg = g.createLinearGradient(0, 22, 0, 56);
  tg.addColorStop(0, '#fff1c4'); tg.addColorStop(0.5, '#e0b04f'); tg.addColorStop(1, '#8a5f1a');
  g.fillStyle = 'rgba(0,0,0,.6)'; g.fillText('BRINE  &  BRASS', PANEL.w / 2 + 2, 41);
  g.fillStyle = tg; g.fillText('BRINE  &  BRASS', PANEL.w / 2, 39);
  g.restore();
  frame(10, 76, PANEL.w - 20, 86);      // score
  frame(10, 170, PANEL.w - 20, 84);     // rank ladder
  frame(10, 262, PANEL.w - 20, 96);     // dive
  frame(10, 366, PANEL.w - 20, 46);     // message line
  frame(10, 420, PANEL.w - 20, 110);    // controls
  g.font = '600 11px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#c9a35a';
  g.textBaseline = 'alphabetic';
  g.fillText('SCORE', 22, 94);
  g.fillText('RANK', 22, 188);
  g.fillText('SALVAGE DIVE', 22, 280);
  return c;
}

export function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

const HINTS = [
  ['Z  \u2190  L-SHIFT', 'Left flipper'],
  ['/  \u2192  R-SHIFT', 'Right + upper flipper'],
  ['SPACE (hold)', 'Plunger'],
  ['X   .   \u2191', 'Nudge left / right / up'],
  ['P  M  F2', 'Pause  Mute  Tuning'],
];
const HINTS_PAD = [
  ['LB  LT  D-PAD \u2190', 'Left flipper'],
  ['RB  RT  D-PAD \u2192', 'Right + upper flipper'],
  ['A (hold)', 'Plunger'],
  ['X   B   Y', 'Nudge left / right / up'],
  ['START', 'Pause'],
];
// Touch: the sides of the screen, the button bar over the nameplate and the speaker button (client.js, index.html).
const HINTS_TOUCH = [
  ['LEFT SIDE', 'Left flipper'],
  ['RIGHT SIDE', 'Right + upper flipper'],
  ['RIGHT SIDE (hold)', 'Plunger, while the ball waits'],
  ['\u25C0  \u25B2  \u25B6  (top bar)', 'Nudge left / up / right'],
  ['SPEAKER (corner)', 'Mute'],
];

// s = { game, message, time, best, pixelScale, ranks, rankMult, flashRank, padHints, touchHints }
export function drawPanel(g, s) {
  const px = s.pixelScale || 1;
  if (!panelBake || panelBakeScale !== px) { panelBake = bakePanel(px); panelBakeScale = px; }
  g.drawImage(panelBake, PANEL.x, PANEL.y, PANEL.w, PANEL.h);
  const x0 = PANEL.x, gm = s.game;
  const amber = '#ffb534';

  // score
  const score = fmt(gm.score);
  dotText(g, score.padStart(13, ' '), x0 + 22, 102, { dot: 4, gap: 1, cols: 13, on: amber, off: 'rgba(255,140,30,0.09)', scale: px });
  g.font = '600 12px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#c9a35a';
  g.textAlign = 'left';
  const ballText = gm.phase === 'over' || gm.phase === 'attract' ? 'BALL -' : `BALL ${gm.ball} OF ${gm.balls}`;
  g.fillText(ballText, x0 + 22, 152);
  g.textAlign = 'right';
  g.fillText(`BEST ${fmt(s.best || 0)}`, x0 + PANEL.w - 22, 152);
  g.textAlign = 'left';

  // rank ladder
  const ranks = s.ranks, n = ranks.length, slotW = (PANEL.w - 44) / n;
  for (let i = 0; i < n; i++) {
    const rx = x0 + 22 + i * slotW, ry = 196;
    const lit = i <= gm.rank, cur = i === gm.rank;
    const pulse = cur && s.flashRank > 0 ? (s.reducedMotion ? 1 : 0.5 + 0.5 * Math.sin(s.time * 30)) : 0;
    g.fillStyle = cur ? `rgba(255,181,52,${0.85 + 0.15 * pulse})` : lit ? 'rgba(184,134,43,.55)' : 'rgba(255,255,255,.05)';
    roundRect(g, rx + 2, ry, slotW - 4, 24, 4); g.fill();
    if (cur) { g.save(); g.globalCompositeOperation = 'lighter'; g.shadowColor = amber; g.shadowBlur = 12 + 20 * pulse; g.fill(); g.restore(); }
    g.fillStyle = cur ? '#1a0f05' : lit ? '#f1cf7a' : '#6b5a40';
    g.font = '700 12px "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    const label = ranks[i].toUpperCase().replace('HARBOUR MASTER', 'H. MASTER');
    g.fillText(label, rx + slotW / 2, ry + 16.5, slotW - 8);
    g.fillStyle = lit ? '#c9a35a' : '#5a4a32';
    g.fillText('x' + s.rankMult[i], rx + slotW / 2, ry + 38);
  }
  g.textAlign = 'right';
  g.font = '700 13px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#f1cf7a';
  g.fillText(`${gm.rankName.toUpperCase()}   SCORES x${gm.mult}`, x0 + PANEL.w - 22, 188);
  g.textAlign = 'left';

  // dive box
  const d = gm.dive;
  g.font = '700 16px "Arial Narrow", Arial, sans-serif';
  if (d) {
    g.fillStyle = '#3fe0b0';
    g.fillText(d.name.toUpperCase(), x0 + 22, 302);
    g.font = '13px "Arial Narrow", Arial, sans-serif';
    g.fillStyle = '#d8ccb0';
    g.fillText(d.goal, x0 + 22, 320);
    const bw = PANEL.w - 44 - 70, frac = Math.min(1, d.progress / d.target);
    g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(x0 + 22, 330, bw, 14);
    const pg = g.createLinearGradient(x0 + 22, 0, x0 + 22 + bw, 0);
    pg.addColorStop(0, '#1d8f73'); pg.addColorStop(1, '#3fe0b0');
    g.fillStyle = pg; g.fillRect(x0 + 22, 330, bw * frac, 14);
    g.fillStyle = '#e9e3d2'; g.font = '700 11px "Arial Narrow", Arial, sans-serif';
    g.fillText(`${d.progress} / ${d.target}`, x0 + 28, 341);
    const tl = Math.max(0, Math.ceil(d.timeLeft));
    g.fillStyle = tl <= 10 && (s.reducedMotion || Math.sin(s.time * 12) > 0) ? '#ff4a3d' : '#ffb534';
    g.font = '700 18px "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'right';
    g.fillText(`${tl}s`, x0 + PANEL.w - 22, 344);
    g.textAlign = 'left';
  } else {
    g.fillStyle = '#8f8064';
    g.fillText(gm.phase === 'attract' || gm.phase === 'over' ? 'NO DIVE' : 'SHOOT THE LIT LANE', x0 + 22, 302);
    g.font = '13px "Arial Narrow", Arial, sans-serif';
    g.fillStyle = '#a99a7c';
    const off = gm.lanes?.offer?.[gm.lanes.cursor];
    g.fillText(off ? `Lit lane starts: ${s.diveName(off)}  (flippers change lanes)` : 'Top lanes start salvage dives.', x0 + 22, 322);
    g.fillText(`Dives completed: ${gm.divesDone}`, x0 + 22, 342);
  }

  // message line
  const msg = (s.message || '').toUpperCase();
  const cols = 22;
  let shown = msg;
  if (msg.length > cols) { const k = Math.floor(s.time * 8) % (msg.length + 6); shown = (msg + '      ' + msg).slice(k, k + cols); }
  const blink = s.messageBlink && !s.reducedMotion && Math.sin(s.time * 14) < -0.3;
  g.fillStyle = '#1a0f05'; g.fillRect(x0 + 16, 372, PANEL.w - 32, 34);
  dotText(g, blink ? '' : shown.padEnd(cols, ' '), x0 + PANEL.w / 2, 379, { dot: 2, gap: 1, cols, on: s.messageColor || amber, off: 'rgba(255,140,30,0.10)', scale: px, align: 'center' });

  // tilt / hull stress gauge inside message frame edge
  // controls
  g.font = '700 12px "Arial Narrow", Arial, sans-serif';
  const hints = s.touchHints ? HINTS_TOUCH : s.padHints ? HINTS_PAD : HINTS;
  for (let i = 0; i < hints.length; i++) {
    const y = 442 + i * 19;
    g.fillStyle = '#f1cf7a'; g.textAlign = 'left'; g.fillText(hints[i][0], x0 + 22, y);
    g.fillStyle = '#b8a888'; g.font = '12px "Arial Narrow", Arial, sans-serif'; g.fillText(hints[i][1], x0 + 160, y);
    g.font = '700 12px "Arial Narrow", Arial, sans-serif';
  }
  g.textAlign = 'left';
}

// Left strip: riveted hull plate with a vertical hull-stress (tilt) gauge and the ball-save lamp.
let stripBake = null, stripBakeScale = 0;
function bakeStrip(px) {
  const c = makeCanvas(Math.ceil(TABLE_X * px), Math.ceil(540 * px));
  const g = c.getContext('2d'); g.scale(px, px);
  const steel = g.createLinearGradient(0, 0, TABLE_X, 0);
  steel.addColorStop(0, '#1b2a2e'); steel.addColorStop(0.6, '#2c3f44'); steel.addColorStop(1, '#12191b');
  g.fillStyle = steel; g.fillRect(0, 0, TABLE_X, 540);
  g.strokeStyle = 'rgba(0,0,0,.5)';
  for (let y = 0; y < 540; y += 90) { g.beginPath(); g.moveTo(0, y); g.lineTo(TABLE_X, y); g.stroke(); }
  g.fillStyle = 'rgba(210,190,140,.55)';
  for (let y = 8; y < 540; y += 22) { g.beginPath(); g.arc(8, y, 2, 0, 7); g.fill(); g.beginPath(); g.arc(TABLE_X - 10, y, 2, 0, 7); g.fill(); }
  // gauge housing
  g.fillStyle = '#0b0a08'; roundRect(g, 20, 120, 30, 300, 12); g.fill();
  g.strokeStyle = '#b8862b'; g.lineWidth = 3; roundRect(g, 20, 120, 30, 300, 12); g.stroke();
  g.save(); g.translate(35, 448); g.font = '700 10px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#c9a35a'; g.textAlign = 'center'; g.fillText('HULL', 0, 0); g.fillText('STRESS', 0, 12); g.restore();
  // porthole
  g.fillStyle = '#b8862b'; g.beginPath(); g.arc(35, 62, 22, 0, 7); g.fill();
  const glass = g.createRadialGradient(29, 56, 2, 35, 62, 18);
  glass.addColorStop(0, '#5fd0d6'); glass.addColorStop(1, '#08212a');
  g.fillStyle = glass; g.beginPath(); g.arc(35, 62, 16, 0, 7); g.fill();
  return c;
}

// s = { tiltMeter 0..1+, warn, tilted, time, pixelScale, depth 0..1 (ball depth), saveLit, reducedMotion }
export function drawStrip(g, s) {
  const px = s.pixelScale || 1;
  if (!stripBake || stripBakeScale !== px) { stripBake = bakeStrip(px); stripBakeScale = px; }
  g.drawImage(stripBake, 0, 0, TABLE_X, 540);
  const frac = Math.max(0, Math.min(1, s.tiltMeter));
  const h = 290 * frac;
  const col = s.tilted ? '#ff4a3d' : s.warn ? (s.reducedMotion || Math.sin(s.time * 16) > 0 ? '#ff4a3d' : '#ffb534') : '#3fe0b0';
  g.fillStyle = col; roundRect(g, 25, 415 - h, 20, Math.max(0, h), 8); g.fill();
  // tick marks
  g.fillStyle = 'rgba(255,255,255,.25)';
  for (let i = 1; i < 6; i++) g.fillRect(22, 125 + i * 48, 6, 1);
  // porthole: depth bubble
  const by = 74 - 20 * (s.depth || 0);
  g.fillStyle = 'rgba(200,255,255,.5)';
  g.beginPath(); g.arc(35 + (s.reducedMotion ? 0 : 4 * Math.sin(s.time * 2)), by, 2.5, 0, 7); g.fill();
}

// Floating score text in table coordinates.
export function drawPopups(g, popups) {
  g.save();
  g.textAlign = 'center';
  g.font = '700 13px Impact, "Arial Narrow Bold", sans-serif';
  for (const p of popups) {
    const a = Math.max(0, Math.min(1, p.life * 2));
    g.globalAlpha = a;
    g.fillStyle = 'rgba(0,0,0,.7)'; g.fillText(p.text, p.x + 1, p.y + 1);
    g.fillStyle = p.color || '#ffe08a'; g.fillText(p.text, p.x, p.y);
  }
  g.restore();
}

// Brass callout plaque over the table (rank-up, dive start, tilt, ball saved). b = { title, sub, t, dur, color }.
export function drawBanner(g, b, cx, cy) {
  const pop = Math.min(1, b.t / 0.14), fade = Math.min(1, (b.dur - b.t) / 0.3);
  const wobble = pop < 1 || b.still ? 0 : 0.03 * Math.sin(b.t * 18) * Math.max(0, 1 - b.t);
  const s = 0.6 + 0.4 * (1 - (1 - pop) * (1 - pop)) + wobble;
  const w = 300, h = b.sub ? 62 : 44;
  g.save();
  g.globalAlpha = Math.max(0, fade);
  g.translate(cx, cy); g.scale(s, s);
  g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 14; g.shadowOffsetY = 5;
  const br = g.createLinearGradient(0, -h / 2, 0, h / 2);
  br.addColorStop(0, '#f1cf7a'); br.addColorStop(0.45, '#b8862b'); br.addColorStop(1, '#6b4a12');
  g.fillStyle = br; roundRect(g, -w / 2, -h / 2, w, h, 10); g.fill();
  g.shadowColor = 'transparent'; g.shadowOffsetY = 0;
  g.fillStyle = 'rgba(14,9,5,.92)'; roundRect(g, -w / 2 + 4, -h / 2 + 4, w - 8, h - 8, 7); g.fill();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '700 24px Impact, "Arial Narrow Bold", sans-serif';
  g.fillStyle = b.color; g.shadowColor = b.color; g.shadowBlur = 10;
  g.fillText(b.title.toUpperCase(), 0, b.sub ? -10 : 1);
  g.shadowBlur = 0;
  if (b.sub) { g.font = '13px "Arial Narrow", Arial, sans-serif'; g.fillStyle = '#e9e3d2'; g.fillText(b.sub, 0, 16); }
  g.restore();
}

// First-run coach card ("first voyage"): replaces the controls frame at the bottom of the panel
// while a fresh profile learns the table. Stage coordinates.
// c = { step, total, parts: [[kind, text]...], sub, t, still } where kind is 'key' or 'txt'.
export function drawCoachCard(g, c) {
  const x = PANEL.x + 14, y = 424, w = PANEL.w - 28, h = 102;
  const a = Math.min(1, c.t / 0.25);
  g.save();
  g.fillStyle = '#120c07';
  roundRect(g, x, y, w, h, 5); g.fill();
  g.globalAlpha = a;
  // a slow teal breath on the frame says "read me" without strobing
  const breathe = c.still ? 0.6 : 0.5 + 0.5 * Math.sin(c.t * 3.2);
  g.strokeStyle = `rgba(63,224,176,${0.3 + 0.5 * breathe})`; g.lineWidth = 1.5;
  roundRect(g, x + 1, y + 1, w - 2, h - 2, 5); g.stroke();
  g.textBaseline = 'middle';
  g.font = '700 12px "Arial Narrow", Arial, sans-serif';
  g.fillStyle = '#3fe0b0'; g.textAlign = 'left';
  g.fillText('FIRST VOYAGE', x + 12, y + 16);
  for (let i = 0; i < c.total; i++) {
    g.fillStyle = i < c.step ? '#3fe0b0' : i === c.step ? '#ffb534' : 'rgba(255,255,255,.12)';
    roundRect(g, x + w - 12 - (c.total - i) * 26 + 4, y + 12, 22, 8, 4); g.fill();
  }
  // instruction: key caps and text, scaled down as a whole if it would overflow
  const fontTxt = '700 17px "Arial Narrow", Arial, sans-serif', fontKey = '700 14px "Arial Narrow", Arial, sans-serif';
  let total = 0;
  for (const [kind, text] of c.parts) { g.font = kind === 'key' ? fontKey : fontTxt; total += g.measureText(text).width + (kind === 'key' ? 16 : 0); }
  const room = w - 24, k = Math.min(1, room / total);
  g.save();
  g.translate(x + 12, y + 50);
  g.scale(k, 1);
  let px = 0;
  for (const [kind, text] of c.parts) {
    if (kind === 'key') {
      g.font = fontKey;
      const kw = g.measureText(text).width + 12;
      g.fillStyle = '#241709'; roundRect(g, px + 1, -11, kw, 22, 4); g.fill();
      g.strokeStyle = '#b8862b'; g.lineWidth = 1.2; g.stroke();
      g.fillStyle = '#b8862b'; g.fillRect(px + 3, 9, kw - 4, 2);
      g.fillStyle = '#f1cf7a'; g.fillText(text, px + 7, 0.5);
      px += kw + 4;
    } else {
      g.font = fontTxt;
      g.fillStyle = '#f4ecd8'; g.fillText(text, px, 0.5);
      px += g.measureText(text).width;
    }
  }
  g.restore();
  if (c.sub) {
    g.font = '13px "Arial Narrow", Arial, sans-serif';
    g.fillStyle = '#b8a888'; g.textAlign = 'left';
    g.fillText(c.sub, x + 12, y + 82, w - 24);
  }
  g.restore();
}

// Teach-by-doing marks (table coordinates): teal rings around the table objects the coach
// step points at. marks = [{ x, y, r }]. Under `still` the rings hold steady instead of pulsing.
export function drawCoachMarks(g, marks, t, still) {
  if (!marks.length) return;
  g.save();
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    const ph = still ? 0.5 : (t * 1.4 + i * 0.17) % 1;
    const r = m.r + 5 + ph * 7;
    g.strokeStyle = `rgba(63,224,176,${0.85 * (1 - ph)})`;
    g.lineWidth = 2;
    g.beginPath(); g.arc(m.x, m.y, r, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(63,224,176,0.55)';
    g.lineWidth = 1;
    g.beginPath(); g.arc(m.x, m.y, m.r + 4, 0, Math.PI * 2); g.stroke();
    if (m.arrow) {
      const ay = m.y - m.r - 26 - (still ? 0 : 2.5 * Math.sin(t * 6));
      g.fillStyle = '#3fe0b0';
      g.beginPath(); g.moveTo(m.x - 6, ay - 6); g.lineTo(m.x + 6, ay - 6); g.lineTo(m.x, ay + 2); g.closePath(); g.fill();
    }
  }
  g.restore();
}
