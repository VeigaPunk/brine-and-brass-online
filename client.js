// Brine and Brass — browser shell: stage, input, screens, glue between physics, rules, render and audio.
import { CONFIG, applyOverrides, LEVERS } from './src/config.js';
import { TABLE } from './src/table.js';
import { createWorld, stepWorld, serveBall, resetDrops, setFlippersEnabled } from './src/physics.js';
import { createGame, startGame, handleEvent, handleInput, tick, DIVES, tiltWarnAt } from './src/rules.js';
import { createRenderer } from './src/render.js';
import { createAudio } from './src/audio.js';
import { runLaunchBatch, batchOk } from './src/physics-check.js';
import { runRulesChecks } from './src/rules-check.js';
import { STAGE, TABLE_X, drawPanel, drawStrip, drawPopups, drawBanner, drawCoachCard, drawCoachMarks, fmt } from './src/ui.js';

const SLUG = 'brine-and-brass';
const KEY = name => `arcade.${SLUG}.${name}`;
const store = {
  get(name, fallback) { try { const v = localStorage.getItem(KEY(name)); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(name, value) { try { localStorage.setItem(KEY(name), JSON.stringify(value)); } catch {} },
  del(name) { try { localStorage.removeItem(KEY(name)); } catch {} },
};

// ---------- tuning: defaults snapshot, saved overrides, ?tune=path:value,... ----------
const DEFAULTS = JSON.parse(JSON.stringify(CONFIG));
const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
let tuneOverrides = store.get('tune', {}) || {};
applyOverrides(CONFIG, tuneOverrides);
const params = new URLSearchParams(location.search);
if (params.get('tune')) {
  const fromUrl = {};
  for (const pair of params.get('tune').split(',')) { const [p, v] = pair.split(':'); if (p && v != null) fromUrl[p.trim()] = +v; }
  applyOverrides(CONFIG, fromUrl);
}

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const canvas = $('game'), g = canvas.getContext('2d');
const ui = {
  overlay: $('overlay'), title: $('title'), howto: $('howto'), result: $('result'), paused: $('paused'),
  start: $('start'), howtoBtn: $('howto-btn'), howtoBack: $('howto-back'), again: $('again'), toTitle: $('to-title'),
  loader: $('loader'), loaderBar: $('loader-bar'), loaderText: $('loader-text'), titleBest: $('title-best'),
  resultKicker: $('result-kicker'), resultRank: $('result-rank'), resultScore: $('result-score'), resultNote: $('result-note'), resultTop: $('result-top'),
  mute: $('mute'), tune: $('tune'), tuneRows: $('tune-rows'), tuneCopy: $('tune-copy'), tuneReset: $('tune-reset'), tuneStatus: $('tune-status'),
  motion: $('motion'), titleBadges: $('title-badges'), resultBadges: $('result-badges'),
  touch: $('touch'), touchPause: $('t-pause'), appLink: $('app-link'), rotate: $('rotate'),
  liveStatus: $('live-status'),
};

// ---------- core objects ----------
const renderer = createRenderer(TABLE);
const audio = createAudio(CONFIG.feel);
let world = createWorld(TABLE, CONFIG.physics);
let game = createGame(CONFIG.rules);
let mode = 'loading';            // loading | title | howto | play | result
let paused = false;
let time = 0;                    // seconds of stage time
let best = +store.get('best', 0) || 0;
game.best = best;
const DIVE_NAME = Object.fromEntries(DIVES.map(d => [d.id, d.name]));
const LANE_LABEL = { wreck: 'WRECK', winch: 'WINCH', cargo: 'CARGO', pressure: 'PRESS', bell: 'BELL' };

// presentation state
const fx = { shake: 0, chase: 0, chaseLen: 1, flashRank: 0, popups: [], resultAt: 0, lastGameOver: null, banner: null };
let bonusGen = 0;               // bumps on restart/title so stale bonus-tick timers stay silent
const banner = (title, sub, dur = 1.8, color = '#ffb534') => { fx.banner = { title, sub, t: 0, dur, color, still: motionReduced }; };
let message = { text: '', until: 0, color: null, blink: false };
let pixelScale = 1, stageK = 1;
let needsDraw = true;          // paused and menus redraw only when something changes the canvas

// ---------- motion comfort: follows the OS reduced-motion setting until the player picks ----------
// Reduced motion turns off screen shake, the impact flash ring and the pulsing/wobbling effects,
// and freezes the drifting water light. Saved as arcade.brine-and-brass.motion.
const osReduced = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
let motionReduced = store.get('motion', null) == null ? osReduced : store.get('motion') === 'reduced';
const shakeK = () => (motionReduced ? 0 : CONFIG.feel.shake);
function setMotion(reduced, persist) {
  motionReduced = reduced;
  document.body.classList.toggle('still', reduced);
  if (ui.motion) { ui.motion.textContent = `Reduced motion: ${reduced ? 'On' : 'Off'}`; ui.motion.setAttribute('aria-pressed', String(reduced)); }
  if (persist) store.set('motion', reduced ? 'reduced' : 'full');
  if (reduced) fx.shake = 0;
  needsDraw = true;
}

// ---------- first voyage coach: four steps taught by doing, saved as arcade.brine-and-brass.coach ----------
const COACH_TOTAL = 4;
// A returning player (a best score saved before the coach existed) starts with the coach finished.
const coach = { step: Math.max(0, Math.min(COACH_TOTAL, Math.floor(+store.get('coach', best > 0 ? COACH_TOTAL : 0) || 0))), t: 0, left: false, right: false };
// 'key' | 'pad' | 'touch': picks the controls the coach, panel, message line and screens name.
// The Android app and touch-first screens start in touch; the last device used wins after that.
let lastInput = globalThis.BrineAndBrassHost || (window.matchMedia && matchMedia('(pointer: coarse)').matches) ? 'touch' : 'key';
function setInputMode(m) {
  if (lastInput === m) return;
  lastInput = m;
  document.body.classList.toggle('touch', m === 'touch');
  needsDraw = true;
}
function coachAdvance(from) {
  if (coach.step !== from) return;
  coach.step++; coach.t = 0;
  store.set('coach', coach.step);
  audio.play('uiSelect');
}
function coachFlip(side) {
  if (coach.step !== 1) return;
  coach[side] = true;
  if (coach.left && coach.right) coachAdvance(1);
}
function coachParts() {
  const pad = lastInput === 'pad';
  switch (coach.step) {
    case 0: return lastInput === 'touch'
      ? { parts: [['txt', 'Hold the '], ['key', 'RIGHT SIDE'], ['txt', ' to pull the plunger, let go to launch']], sub: 'Longer hold, harder shot. A finger on the plunger works too.' }
      : { parts: pad ? [['txt', 'Hold '], ['key', 'A'], ['txt', ' to pull the plunger, let go to launch']] : [['txt', 'Hold '], ['key', 'SPACE'], ['txt', ' to pull the plunger, let go to launch']], sub: 'Longer hold, harder shot. The plunger lane is on the right.' };
    case 1: return lastInput === 'touch'
      ? { parts: [['key', 'LEFT SIDE'], ['txt', ' left flipper    '], ['key', 'RIGHT SIDE'], ['txt', ' right flipper']], sub: 'A thumb on each side. Time the flip as the ball reaches the flipper.' }
      : { parts: pad ? [['key', 'LB'], ['txt', ' left flipper    '], ['key', 'RB'], ['txt', ' right flipper']] : [['key', 'Z'], ['txt', ' or '], ['key', '\u2190'], ['txt', ' left flipper    '], ['key', '/'], ['txt', ' or '], ['key', '\u2192'], ['txt', ' right flipper']], sub: 'Try both. Time the flip as the ball reaches the flipper.' };
    case 2: return { parts: [['txt', 'Every flip moves the blinking top lane']], sub: 'Roll the ball through the blinking lane to start the salvage dive it names.' };
    default: return { parts: [['txt', 'Dive on! Hit the ringed targets']], sub: 'Finish the goal before the dive timer runs out to be promoted.' };
  }
}
const LANES = ['laneA', 'laneB', 'laneC'];
const LIGHT_BY_ID = Object.fromEntries(TABLE.lights.map(l => [l.id, l]));
const coachMarks = [];
function coachMarksFor() {
  coachMarks.length = 0;
  if (mode !== 'play' || coach.step >= COACH_TOTAL || game.phase === 'over') return coachMarks;
  if (coach.step === 0 && game.phase === 'ready') {
    const pl = TABLE.plunger;
    coachMarks.push({ x: (pl.laneX0 + pl.laneX1) / 2, y: (pl.restY || TABLE.h - 40) + 18, r: 9 });
  } else if (coach.step === 1 && game.phase === 'live') {
    for (const f of TABLE.flippers) {
      if (f.id === 'U' || (f.id === 'L' ? coach.left : coach.right)) continue;
      coachMarks.push({ x: f.pivot[0] + Math.cos(f.restAngle) * f.len * 0.5, y: f.pivot[1] + Math.sin(f.restAngle) * f.len * 0.5, r: f.len * 0.42 });
    }
  } else if (coach.step === 2 && !game.dive && game.lanes) {
    const L = LIGHT_BY_ID[LANES[game.lanes.cursor]];
    if (L) coachMarks.push({ x: L.x, y: L.y, r: L.r, arrow: true });
  } else if (coach.step === 3 && game.dive && game.lights) {
    for (const id in game.lights) {
      if (game.lights[id] !== 'blink' || id === 'save' || id.startsWith('rank') || id.startsWith('lane')) continue;
      const L = LIGHT_BY_ID[id];
      if (L) coachMarks.push({ x: L.x, y: L.y, r: L.r });
    }
  }
  return coachMarks;
}

// ---------- salvage log: a persistent collection of ranks reached and dive types completed ----------
// Saved as arcade.brine-and-brass.log = { games, bestRank, dives: { wreck: n, ... } }. Seeded from the
// older bestRank key so returning players keep their best rank.
const RANK_SHORT = ['Deckhand', 'Rigger', 'Diver', 'Bosun', 'Captain', 'H. Master'];
function loadLog() {
  const raw = store.get('log', null);
  const log = { games: 0, bestRank: -1, dives: {} };
  if (raw && typeof raw === 'object') {
    log.games = Math.max(0, Math.floor(+raw.games || 0));
    log.bestRank = Number.isFinite(+raw.bestRank) ? Math.floor(+raw.bestRank) : -1;
    for (const d of DIVES) log.dives[d.id] = Math.max(0, Math.floor(+raw.dives?.[d.id] || 0));
  } else {
    const old = store.get('bestRank', null);
    if (old != null && Number.isFinite(+old)) { log.bestRank = Math.floor(+old); log.games = 1; }
    for (const d of DIVES) log.dives[d.id] = 0;
  }
  return log;
}
let salvageLog = loadLog();
let sessionDives = {};
function renderBadges(el, fresh) {
  if (!el) return;
  el.innerHTML = '';
  const row = (label, items) => {
    const r = document.createElement('div'); r.className = 'badge-row';
    const l = document.createElement('span'); l.className = 'badge-label'; l.textContent = label;
    r.append(l);
    for (const it of items) {
      const b = document.createElement('span');
      b.className = 'badge' + (it.got ? ' got' : '') + (fresh && fresh.has(it.key) ? ' new' : '');
      b.textContent = it.text; b.title = it.title;
      r.append(b);
    }
    el.append(r);
  };
  const ranks = CONFIG.rules.ranks;
  row('Ranks', ranks.map((name, i) => ({ key: 'rank' + i, text: RANK_SHORT[i] || name, title: `${name}${i <= salvageLog.bestRank ? ' — reached' : ''}`, got: i <= salvageLog.bestRank })));
  row('Dives', DIVES.map(d => ({ key: 'dive:' + d.id, text: LANE_LABEL[d.id] || d.name, title: `${d.name}: ${d.goal}${salvageLog.dives[d.id] ? ` — completed ${salvageLog.dives[d.id]}x` : ''}`, got: salvageLog.dives[d.id] > 0 })));
  const got = Math.max(0, salvageLog.bestRank + 1) + DIVES.filter(d => salvageLog.dives[d.id] > 0).length;
  el.setAttribute('aria-label', `Salvage log: ${got} of ${ranks.length + DIVES.length} badges`);
}

// ---------- gamepad: standard mapping, polled once per fixed step ----------
const pad = { left: false, right: false, plunger: false, blockA: false, prev: {} };
function pollPad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : null;
  let gp = null;
  if (pads) for (const p of pads) if (p && p.connected !== false && p.buttons) { gp = p; break; }
  if (!gp) { pad.left = pad.right = pad.plunger = false; pad.prev = {}; return; }
  const b = i => { const x = gp.buttons[i]; return !!x && (x.pressed || x.value > 0.5); };
  const now = { left: b(4) || b(6) || b(14), right: b(5) || b(7) || b(15), a: b(0), bBtn: b(1), x: b(2), y: b(3) || b(12), start: b(9) };
  const was = pad.prev;
  const hit = k => now[k] && !was[k];
  pad.prev = now;
  if (Object.values(now).some(Boolean)) {
    setInputMode('pad');
    audio.unlock();
  }
  // A that started the game must be let go before it can pull the plunger
  if (pad.blockA && !now.a) pad.blockA = false;
  pad.left = now.left; pad.right = now.right; pad.plunger = now.a && !pad.blockA;
  if (mode === 'title') {
    if ((hit('a') || hit('start')) && !ui.start.disabled) { pad.blockA = true; startPlay(); }
    else if (hit('y')) { showScreen('howto'); audio.play('uiSelect'); }
    pad.plunger = false;
    return;
  }
  if (mode === 'howto') { if (hit('a') || hit('bBtn')) { showScreen('title'); audio.play('uiMove'); } return; }
  if (mode === 'result') {
    if ((hit('a') || hit('start')) && time - fx.resultAt > 0.6) { pad.blockA = true; startPlay(); }
    else if (hit('bBtn')) toTitle();
    pad.plunger = false;
    return;
  }
  if (mode !== 'play') return;
  if (hit('start')) { setPaused(!paused); return; }
  if (paused) { if (hit('a')) setPaused(false); pad.left = pad.right = pad.plunger = false; return; }
  if (hit('left')) { latch.left = true; handleInput(game, 'flipL'); coachFlip('left'); }
  if (hit('right')) { latch.right = true; handleInput(game, 'flipR'); coachFlip('right'); }
  if (hit('x')) nudgeQueue.push('left');
  if (hit('bBtn')) nudgeQueue.push('right');
  if (hit('y')) nudgeQueue.push('up');
}

// ---------- layout: fixed 960x540 stage, letterboxed, crisp backing store ----------
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  stageK = Math.min(innerWidth / STAGE.w, innerHeight / STAGE.h);
  const cssW = STAGE.w * stageK, cssH = STAGE.h * stageK;
  const left = stageLeft = Math.round((innerWidth - cssW) / 2), top = stageTop = Math.round((innerHeight - cssH) / 2);
  Object.assign(canvas.style, { width: cssW + 'px', height: cssH + 'px', left: left + 'px', top: top + 'px' });
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
  ui.overlay.style.transform = `translate(${left}px, ${top}px) scale(${stageK})`;
  // Lying down, the touch bar's buttons keep 48 CSS px as far as the panel has room for them (down to a stage 286 px high);
  // upright, the stage is so small that they would cover the score, so they scale with it.
  const barK = innerHeight > innerWidth ? 1 : Math.max(.53, Math.min(1, stageK));
  document.documentElement.style.setProperty('--stage-k', barK);
  document.documentElement.style.setProperty('--nudge-min-w', Math.max(66, 48 / barK) + 'px');
  // A screen held upright leaves the stage a strip; the bar above it then carries the "turn the screen" line (touch only, style.css).
  ui.rotate.style.height = top + 'px';
  document.body.classList.toggle('upright', innerHeight > innerWidth && top >= 110);
  const ps = Math.max(1, Math.min(4, Math.ceil(stageK * dpr * 2) / 2));
  if (ps !== pixelScale || !baked) { pixelScale = ps; if (mode !== 'loading') { renderer.bake(pixelScale); baked = true; } }
  needsDraw = true;
}
let baked = false, stageLeft = 0, stageTop = 0;
addEventListener('resize', resize);

// ---------- input: held keys + per-frame tap latches so a tap is never lost ----------
const BIND = {
  left: ['KeyZ', 'ShiftLeft', 'ArrowLeft'],
  right: ['Slash', 'ShiftRight', 'ArrowRight', 'NumpadDivide'],
  plunger: ['Space', 'Enter', 'ArrowDown', 'NumpadEnter'],
  nudgeLeft: ['KeyX'], nudgeRight: ['Period'], nudgeUp: ['ArrowUp'],
};
const GAME_KEYS = new Set(Object.values(BIND).flat().concat(['KeyP', 'Escape', 'KeyM', 'F2', 'KeyH']));
const held = new Set();
const latch = { left: false, right: false, plunger: false };
const actionHeld = { left: false, right: false, plunger: false };
const nudgeQueue = [];
let plungerReleaseAt = -1;       // frame countdown for scripted launches
const isDown = name => BIND[name].some(c => held.has(c));

addEventListener('keydown', e => {
  if (e.code === 'F2') { e.preventDefault(); toggleTune(); return; }
  if (e.code === 'Escape' && !ui.tune.hidden) { e.preventDefault(); toggleTune(); return; }
  if (e.code === 'KeyM' && !e.repeat) { e.preventDefault(); setMuted(!audio.muted); return; }
  if (e.code === 'KeyP' && !e.repeat && mode === 'play') { e.preventDefault(); setPaused(!paused); return; }
  if (e.target instanceof Element && e.target.closest('button, a, [role="button"]') && (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter')) return;
  if (e.target instanceof HTMLInputElement) return;
  if (GAME_KEYS.has(e.code)) e.preventDefault();
  const first = !held.has(e.code);
  if (!e.code.startsWith('F')) setInputMode('key');
  held.add(e.code);
  audio.unlock();
  if (mode === 'title') {
    if (!e.repeat && (BIND.plunger.includes(e.code))) { if (!ui.start.disabled) startPlay(); return; }
    if (e.code === 'KeyH') { showScreen('howto'); audio.play('uiSelect'); }
    return;
  }
  if (mode === 'howto') { if (e.code === 'Escape' || BIND.plunger.includes(e.code)) { showScreen('title'); audio.play('uiMove'); } return; }
  if (mode === 'result') {
    if (!e.repeat && BIND.plunger.includes(e.code) && time - fx.resultAt > 0.6) startPlay();
    if (e.code === 'Escape') toTitle();
    return;
  }
  if (mode !== 'play') return;
  if ((e.code === 'KeyP' || e.code === 'Escape') && !e.repeat) { setPaused(!paused); return; }
  if (paused) { if (!e.repeat) setPaused(false); return; }
  if (!first || e.repeat) return;
  if (BIND.left.includes(e.code)) { latch.left = true; handleInput(game, 'flipL'); coachFlip('left'); }
  if (BIND.right.includes(e.code)) { latch.right = true; handleInput(game, 'flipR'); coachFlip('right'); }
  if (BIND.plunger.includes(e.code)) latch.plunger = true;
  if (BIND.nudgeLeft.includes(e.code)) nudgeQueue.push('left');
  if (BIND.nudgeRight.includes(e.code)) nudgeQueue.push('right');
  if (BIND.nudgeUp.includes(e.code)) nudgeQueue.push('up');
});
addEventListener('keyup', e => { held.delete(e.code); });
const clearKeys = () => { held.clear(); fingers.clear(); latch.left = latch.right = latch.plunger = false; };
addEventListener('blur', () => { clearKeys(); if (mode === 'play') setPaused(true); });
document.addEventListener('visibilitychange', () => { audio.setHidden(document.hidden); if (document.hidden) { clearKeys(); if (mode === 'play') setPaused(true); } });
// Any finger on any control (Play, How to Play, the result buttons) switches the prompts to touch; a mouse back to keys.
addEventListener('pointerdown', e => { if (e.pointerType === 'touch') setInputMode('touch'); else if (e.pointerType === 'mouse') setInputMode('key'); }, true);

// Buttons
ui.start.addEventListener('click', () => startPlay());
ui.howtoBtn.addEventListener('click', () => { audio.unlock(); audio.play('uiSelect'); showScreen('howto'); });
ui.howtoBack.addEventListener('click', () => { audio.play('uiMove'); showScreen('title'); });
ui.again.addEventListener('click', () => startPlay());
ui.toTitle.addEventListener('click', () => toTitle());
ui.paused.addEventListener('click', () => setPaused(false));
ui.mute.addEventListener('click', () => { audio.unlock(); setMuted(!audio.muted); ui.mute.blur(); });
ui.motion.addEventListener('click', () => { audio.unlock(); audio.play('uiMove'); setMotion(!motionReduced, true); });

// ---------- touch: a side of the screen for each flipper and for the plunger, buttons for nudge and pause ----------
// Every finger takes one role when it lands and keeps it until it lifts, so both flippers can be
// held at once. Left side: left flipper. Right side: right flipper (and the upper one, as on the
// keyboard), except that a finger landing on the plunger or right of it while the ball waits there
// pulls the plunger instead; lifting it launches. Mouse clicks are not flipper presses.
// The sides meet on the playfield's own centre line, between the lower flippers, so a finger on a
// flipper works that flipper and the whole score panel is "right". In the bars above and below an
// upright stage, where thumbs rest, they meet in the middle of the screen.
const flipperX = id => TABLE.flippers.find(f => f.id === id).pivot[0];
const SIDE_LINE = TABLE_X + (flipperX('L') + flipperX('R')) / 2;                 // stage x
const PLUNGER_LINE = TABLE_X + (flipperX('R') + TABLE.plunger.x) / 2;            // stage x
function touchRole(x, y) {
  const level = y >= stageTop && y <= stageTop + STAGE.h * stageK;
  const line = at => (level ? stageLeft + at * stageK : innerWidth / 2);
  if (x < line(SIDE_LINE)) return 'left';
  return world.ball.mode === 'plunger' && x >= line(PLUNGER_LINE) ? 'plunger' : 'right';
}
const fingers = new Map();       // pointerId -> 'left' | 'right' | 'plunger'
const fingerHeld = role => { for (const r of fingers.values()) if (r === role) return true; return false; };
ui.touch.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return;
  e.preventDefault();
  setInputMode('touch');
  audio.unlock();
  if (mode !== 'play' || paused) return;
  const role = touchRole(e.clientX, e.clientY);
  const first = !fingerHeld(role);
  fingers.set(e.pointerId, role);
  try { ui.touch.setPointerCapture(e.pointerId); } catch {}
  if (!first) return;
  if (role === 'left') { latch.left = true; handleInput(game, 'flipL'); coachFlip('left'); }
  else if (role === 'right') { latch.right = true; handleInput(game, 'flipR'); coachFlip('right'); }
  else latch.plunger = true;
});
const fingerUp = e => { fingers.delete(e.pointerId); };
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) ui.touch.addEventListener(type, fingerUp);
ui.touch.addEventListener('contextmenu', e => e.preventDefault());
// Nudge acts on the press, like the keys; the buttons never take focus.
for (const b of document.querySelectorAll('#touchbar [data-nudge]')) {
  b.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (e.pointerType !== 'mouse') setInputMode('touch');
    if (mode === 'play' && !paused) nudgeQueue.push(b.dataset.nudge);
  });
}
ui.touchPause.addEventListener('click', () => { if (mode === 'play') setPaused(true); });

// The site's Android download page (app/): not offered inside the app or the OpenGame workspace.
const inApp = !!globalThis.BrineAndBrassHost;
let framed = true;
try { framed = window.top !== window.self; } catch {}
ui.appLink.hidden = inApp || framed || location.pathname.includes('/api/games/');

function setMuted(m) {
  audio.setMuted(m);
  ui.mute.classList.toggle('off', m);
  ui.mute.setAttribute('aria-label', m ? 'Unmute sound' : 'Mute sound');
  ui.mute.title = m ? 'Unmute (M)' : 'Mute (M)';
  store.set('muted', m);
}
function setPaused(p) {
  if (p === paused) return;
  paused = p;
  needsDraw = true;
  ui.paused.hidden = !p;
  if (p) {
    clearKeys();
    world.plunger.held = false;
    world.plunger.charge = 0;
    latch.plunger = false;
    actionHeld.left = actionHeld.right = actionHeld.plunger = false;
    plungerReleaseAt = -1;
    audio.charge(null);
    ui.paused.focus?.({ preventScroll: true });
    if (ui.liveStatus) ui.liveStatus.textContent = 'Paused. Tap the screen or press P to continue.';
  } else {
    if (ui.paused.contains(document.activeElement)) document.activeElement.blur();
    if (ui.liveStatus) ui.liveStatus.textContent = 'Game resumed';
  }
}
function showScreen(name) {
  mode = name;
  needsDraw = true;
  ui.title.hidden = name !== 'title';
  ui.howto.hidden = name !== 'howto';
  ui.result.hidden = name !== 'result';
  ui.paused.hidden = true;
  document.body.classList.toggle('playing', name === 'play');
  paused = false;
  if (name === 'howto') {
    store.set('seenHowto', true); ui.howtoBtn.classList.remove('fresh');
    ui.howto.focus?.({ preventScroll: true });
  }
  if (name === 'title') {
    ui.titleBest.textContent = best ? `Best salvage: ${fmt(best)}` : 'No salvage logged yet';
    ui.howtoBtn.classList.toggle('fresh', !store.get('seenHowto', false));
    renderBadges(ui.titleBadges, null);
    ui.start.focus?.({ preventScroll: true });
  }
  if (name === 'play' && document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

// ---------- game flow ----------
function startPlay() {
  audio.unlock();
  audio.play('start');
  clearKeys();
  world = createWorld(TABLE, CONFIG.physics);
  game = createGame(CONFIG.rules);
  game.best = best;
  fx.popups.length = 0; fx.chase = 0; fx.flashRank = 0; fx.shake = 0; fx.lastGameOver = null; fx.banner = null;
  message = { text: '', until: 0, color: null, blink: false };
  sessionDives = {};
  bonusGen++;
  coach.t = 0; coach.left = coach.right = false;
  showScreen('play');
  startGame(game);
  drainOut();
  audio.startMusic();
  audio.setMood('calm');
}
function toTitle() {
  audio.play('uiMove');
  bonusGen++;
  world = createWorld(TABLE, CONFIG.physics);
  game = createGame(CONFIG.rules);
  game.best = best;
  showScreen('title');
}

function say(text, sec = 2, opts = {}) { message = { text, until: time + sec, color: opts.color || null, blink: !!opts.blink }; }

// Stereo position of a table event: the left of the table pans left, the right pans right.
const panAt = x => (Number.isFinite(x) ? Math.max(-0.7, Math.min(0.7, (x / TABLE.w) * 2 - 1)) : 0);
function onPhysicsEvent(ev) {
  const sp = ev.speed || 0;
  const pan = panAt(ev.x);
  switch (ev.type) {
    case 'flip': if (ev.id !== 'U') audio.play(ev.up ? 'flipUp' : 'flipDown', { pan: ev.id === 'L' ? -0.35 : 0.35 }); break;
    case 'flipperHit': audio.play('flipperHit', { speed: sp, pan }); if (sp > 900) renderer.fx('spark', ev.x, ev.y); break;
    case 'wall': audio.play('wall', { speed: sp, pan }); break;
    case 'rubber': audio.play('rubber', { speed: sp, pan }); break;
    case 'bumper': audio.play('bumper', { pan }); renderer.fx('bumper', ev.x, ev.y); fx.shake = Math.max(fx.shake, 1.6 * shakeK()); break;
    case 'sling': audio.play('sling', { pan }); renderer.fx('sling', ev.x, ev.y); fx.shake = Math.max(fx.shake, 1.0 * shakeK()); break;
    case 'drop': audio.play('drop', { pan }); renderer.fx('drop', ev.x, ev.y); break;
    case 'spinner': audio.play('spinner', { pan }); break;
    case 'rollover': audio.play('rollover', { pan }); break;
    case 'rampEnter': audio.play('rampEnter', { pan }); break;
    case 'rampMade': audio.play('rampMade', { pan }); renderer.fx('spark', ev.x, ev.y); break;
    case 'rampFail': audio.play('rampFail', { pan }); break;
    case 'sinkEnter': audio.play('sinkEnter', { pan }); renderer.fx('splash', ev.x, ev.y); break;
    case 'sinkEject': audio.play('sinkEject', { pan }); renderer.fx('splash', ev.x, ev.y); fx.shake = Math.max(fx.shake, 2 * shakeK()); break;
    case 'launch': {
      const p = CONFIG.physics.plunger;
      audio.play('launch', { power: Math.max(0, Math.min(1, (sp - p.minSpeed) / Math.max(1, p.maxSpeed - p.minSpeed))), pan });
      renderer.fx('launch', ev.x, ev.y);
      coachAdvance(0);
      break;
    }
    case 'nudge': audio.play('nudge'); break;
    case 'drain': audio.play('drain', { pan }); renderer.fx('drain', ev.x, Math.min(ev.y, TABLE.h - 4)); break;
  }
}

function drainOut() {
  const out = game.out;
  needsDraw = true;
  for (let i = 0; i < out.length; i++) {
    const o = out[i];
    switch (o.type) {
      case 'serve': serveBall(world); break;
      case 'resetDrops': resetDrops(world, o.bank); break;
      case 'flippers': setFlippersEnabled(world, o.enabled); break;
      case 'score':
        if (o.points >= 500 && o.x != null) {
          // One hit can score several times (a target that finishes its bank and the dive): stack this step's
          // numbers upward instead of overprinting them.
          let y = o.y - 10;
          for (let moved = true; moved;) {
            moved = false;
            for (const p of fx.popups) if (p.life === 1 && Math.abs(p.x - o.x) < 30 && Math.abs(p.y - y) < 13) { y = p.y - 14; moved = true; }
          }
          fx.popups.push({ text: '+' + fmt(o.points), x: o.x, y, life: 1, color: o.points >= 10000 ? '#3fe0b0' : '#ffe08a' });
        }
        if (fx.popups.length > 14) fx.popups.shift();
        break;
      case 'message': say(o.text, o.sec ?? 2); break;
      case 'diveStart': audio.play('diveStart'); audio.setMood('dive'); fx.shake = Math.max(fx.shake, 2 * shakeK()); banner(o.name || 'Salvage dive', o.goal || '', 1.6, '#3fe0b0'); coachAdvance(2); break;
      case 'diveProgress': audio.play('diveProgress'); break;
      case 'diveComplete': audio.play('diveComplete'); audio.setMood('calm'); sessionDives[o.id] = (sessionDives[o.id] || 0) + 1; coachAdvance(3); break;
      case 'diveFailed': audio.play('diveFail'); audio.setMood('calm'); coachAdvance(3); break;
      case 'rankUp':
        audio.play('rankUp');
        fx.chase = fx.chaseLen = 1.8; fx.flashRank = 2.2; fx.shake = Math.max(fx.shake, 6 * shakeK());
        renderer.fx('rankUp', TABLE.w / 2, TABLE.h * 0.55);
        say(`PROMOTED: ${o.name}`, 3, { color: '#3fe0b0', blink: true });
        banner(`Promoted: ${o.name}`, `Every score x${o.mult}`, 2.2);
        break;
      case 'harbourMaster':
        audio.play('harbourMaster');
        fx.chase = fx.chaseLen = 3.2; fx.flashRank = 3.5; fx.shake = Math.max(fx.shake, 9 * shakeK());
        renderer.fx('rankUp', TABLE.w / 2, TABLE.h * 0.4); renderer.fx('rankUp', TABLE.w / 2, TABLE.h * 0.7);
        banner('Harbour Master', 'The harbour is yours', 3.2);
        break;
      case 'laneChange': audio.play('laneChange'); break;
      case 'laneSet': audio.play('laneSet'); fx.chase = fx.chaseLen = 0.8; break;
      case 'dropBank': audio.play('dropBank'); break;
      case 'lightShow': if (fx.chase <= 0) { fx.chase = fx.chaseLen = 0.9; } break;
      case 'tiltWarn': audio.play('tiltWarn'); fx.shake = Math.max(fx.shake, 3 * shakeK()); say('DANGER', 1.5, { color: '#ff4a3d', blink: true }); break;
      case 'tilt': audio.play('tilt'); audio.setMood('danger'); audio.charge(null); fx.shake = Math.max(fx.shake, 9 * shakeK()); say('TILT', 3, { color: '#ff4a3d', blink: true }); banner('Tilt', 'Flippers dead until the next ball', 2.2, '#ff4a3d'); break;
      case 'ballSaved': audio.play('ballSave'); banner('Ball saved', 'Launch again', 1.2, '#3fe0b0'); break;
      case 'ballLost': {
        // bonus count-up ticks; a restart or a return to the title silences any still pending
        const gen = bonusGen;
        for (let k = 0; k < 5; k++) setTimeout(() => { if (gen === bonusGen) audio.play('bonusTick'); }, 140 * k + 300);
        audio.setMood('calm');
        if (coach.step === 3) coachAdvance(3);
        break;
      }
      case 'gameOver': onGameOver(o); break;
    }
  }
  out.length = 0;
}

function onGameOver(o) {
  audio.play('gameOver');
  audio.charge(null);
  const score = Math.floor(o.score ?? game.score);
  const prevBest = best;
  if (score > best) { best = score; store.set('best', best); }
  game.best = best;
  const top = (store.get('top', []) || []).filter(e => e && Number.isFinite(e.score));
  const entry = { score, rank: o.rankName ?? game.rankName, at: Date.now() };
  top.push(entry); top.sort((a, b) => b.score - a.score); top.length = Math.min(top.length, 5);
  store.set('top', top);
  const bestRank = Math.max(+store.get('bestRank', 0) || 0, o.rank ?? game.rank);
  store.set('bestRank', bestRank);
  // salvage log: merge this game's ranks and dives, note which badges are new
  const runRank = o.rank ?? game.rank;
  const newBadges = new Set();
  for (let i = Math.max(0, salvageLog.bestRank + 1); i <= runRank; i++) newBadges.add('rank' + i);
  for (const id in sessionDives) if (!salvageLog.dives[id]) newBadges.add('dive:' + id);
  salvageLog.games++;
  salvageLog.bestRank = Math.max(salvageLog.bestRank, runRank);
  for (const id in sessionDives) salvageLog.dives[id] = (salvageLog.dives[id] || 0) + sessionDives[id];
  store.set('log', salvageLog);
  fx.lastGameOver = { score, prevBest, rank: runRank, rankName: o.rankName ?? game.rankName, harbourMaster: !!(o.harbourMaster ?? game.harbourMaster), top, entry, dives: game.divesDone, newBadges };
  fx.resultAt = time + 1.6;   // result card appears after a short beat over the table
}

function showResult() {
  const r = fx.lastGameOver;
  ui.resultKicker.textContent = r.harbourMaster ? 'The harbour is yours' : 'Last ball drained';
  ui.resultRank.textContent = r.rankName;
  const pips = document.getElementById('result-pips');
  pips.innerHTML = '';
  CONFIG.rules.ranks.forEach((name, i) => {
    const pip = document.createElement('span');
    pip.className = i < r.rank ? 'done' : i === r.rank ? 'cur' : '';
    pip.title = name;
    pips.append(pip);
  });
  ui.resultScore.textContent = fmt(r.score);
  const notes = [];
  notes.push(r.score > r.prevBest ? 'New best salvage!' : `Best salvage: ${fmt(best)}`);
  notes.push(`${r.dives} dive${r.dives === 1 ? '' : 's'} completed`);
  if (r.newBadges.size) notes.push(`${r.newBadges.size} new badge${r.newBadges.size === 1 ? '' : 's'}`);
  ui.resultNote.textContent = notes.join(' · ');
  renderBadges(ui.resultBadges, r.newBadges);
  ui.resultTop.innerHTML = '';
  for (const e of r.top) {
    const li = document.createElement('li');
    if (e === r.entry) li.className = 'me';
    const span = document.createElement('span'); span.textContent = e.rank;
    li.append(span, document.createTextNode(fmt(e.score)));
    ui.resultTop.append(li);
  }
  showScreen('result');
  fx.resultAt = time;
  audio.stopMusic();
  ui.again.focus?.({ preventScroll: true });
}

// ---------- fixed 60 Hz step ----------
const DT = 1 / 60;
let frameCount = 0;
function step() {
  if (!paused) time += DT;
  frameCount++;
  pollPad();
  if (mode === 'play' && !paused) {
    if (plungerReleaseAt > 0 && --plungerReleaseAt === 0) actionHeld.plunger = false;
    const input = {
      left: isDown('left') || latch.left || actionHeld.left || pad.left || fingerHeld('left'),
      right: isDown('right') || latch.right || actionHeld.right || pad.right || fingerHeld('right'),
      plunger: isDown('plunger') || latch.plunger || actionHeld.plunger || pad.plunger || fingerHeld('plunger'),
      nudge: game.phase === 'live' && !game.tilt.tilted ? (nudgeQueue.shift() ?? null) : (nudgeQueue.length = 0, null),
    };
    latch.left = latch.right = latch.plunger = false;
    stepWorld(world, input);
    for (const ev of world.events) { handleEvent(game, ev); onPhysicsEvent(ev); }
    tick(game, DT);
    drainOut();
    audio.charge(world.ball.mode === 'plunger' && input.plunger ? world.plunger.charge : null);
    if (game.phase === 'over' && fx.lastGameOver && mode === 'play' && time >= fx.resultAt) showResult();
  } else if (mode === 'title' || mode === 'howto') {
    stepWorld(world, { left: false, right: false, plunger: false, nudge: null });
  }
  fx.shake = motionReduced ? 0 : Math.max(0, fx.shake - DT * 14);
  coach.t += DT;
  fx.chase = Math.max(0, fx.chase - DT);
  fx.flashRank = Math.max(0, fx.flashRank - DT);
  if (fx.banner && (fx.banner.t += DT) >= fx.banner.dur) fx.banner = null;
  for (const p of fx.popups) { p.life -= DT * 0.9; p.y -= DT * 22; }
  while (fx.popups.length && fx.popups[0].life <= 0) fx.popups.shift();
}

// ---------- draw ----------
const attractLights = {};
function lightsView() {
  if (mode === 'title' || mode === 'howto' || mode === 'loading') {
    const n = TABLE.lights.length, k = motionReduced ? 0 : Math.floor(time * 9);
    TABLE.lights.forEach((l, i) => { attractLights[l.id] = (i + k) % 6 === 0 || (n - i + k) % 9 === 0 ? 'on' : 'off'; });
    return attractLights;
  }
  return game.lights || {};
}
function labelsView() {
  const offer = game.lanes?.offer || ['wreck', 'winch', 'cargo'];
  return { laneA: LANE_LABEL[offer[0]] || '', laneB: LANE_LABEL[offer[1]] || '', laneC: LANE_LABEL[offer[2]] || '' };
}
function currentMessage() {
  if (time < message.until) return message;
  const gm = game;
  let text;
  if (mode === 'title' || mode === 'howto' || mode === 'loading') text = Math.floor(time / 3) % 2 ? `BEST ${fmt(best)}` : lastInput === 'touch' ? 'TAP PLAY TO START' : 'PRESS SPACE TO PLAY';
  else if (gm.phase === 'ready') text = lastInput === 'touch' ? 'HOLD RIGHT TO LAUNCH' : 'HOLD SPACE TO LAUNCH';
  else if (gm.phase === 'ballOver') text = `BONUS ${fmt(gm.bonus || 0)}`;
  else if (gm.phase === 'over') text = 'GAME OVER';
  else if (gm.tilt?.tilted) text = 'TILT';
  else if (gm.dive) text = `${(LANE_LABEL[gm.dive.id] || gm.dive.id).toUpperCase()} ${gm.dive.progress}/${gm.dive.target}  ${Math.max(0, Math.ceil(gm.dive.timeLeft))}S`;
  else text = 'SHOOT THE LIT LANE';
  return { text, color: gm.tilt?.tilted ? '#ff4a3d' : null, blink: false };
}

function draw() {
  const k = canvas.width / STAGE.w;
  g.setTransform(k, 0, 0, k, 0, 0);
  g.fillStyle = '#120c07';
  g.fillRect(0, 0, STAGE.w, STAGE.h);
  if (!baked) return;
  const tiltCfg = CONFIG.rules.tilt;
  drawStrip(g, {
    tiltMeter: (game.tilt?.meter || 0) / tiltCfg.tiltAt, warn: (game.tilt?.meter || 0) >= tiltWarnAt(tiltCfg), tilted: !!game.tilt?.tilted,
    time, pixelScale, reducedMotion: motionReduced, depth: world.ball && world.ball.mode !== 'none' ? Math.max(0, Math.min(1, world.ball.y / TABLE.h)) : 0,
  });
  // table, with presentation shake
  const sh = fx.shake;
  const sx = sh ? Math.sin(time * 91) * sh : 0, sy = sh ? Math.cos(time * 77) * sh * 0.7 : 0;
  g.save();
  g.translate(TABLE_X + sx, sy);
  g.beginPath(); g.rect(-4, -4, TABLE.w + 8, TABLE.h + 8); g.clip();
  renderer.draw(g, {
    world, lights: lightsView(), labels: labelsView(), time,
    tilted: !!game.tilt?.tilted, chase: fx.chase > 0 ? 1 - fx.chase / fx.chaseLen : 0,
    plungerCharge: world.ball?.mode === 'plunger' ? world.plunger.charge : 0,
    reducedMotion: motionReduced,
  });
  const showCoach = mode === 'play' && coach.step < COACH_TOTAL && game.phase !== 'over';
  if (showCoach) drawCoachMarks(g, coachMarksFor(), time, motionReduced);
  drawPopups(g, fx.popups);
  if (fx.banner) drawBanner(g, fx.banner, TABLE.w / 2 - 14, TABLE.h * 0.22);
  g.restore();
  const m = currentMessage();
  drawPanel(g, {
    game: mode === 'play' || mode === 'result' ? game : { ...game, phase: 'attract' },
    message: m.text, messageColor: m.color, messageBlink: m.blink, time, best, pixelScale,
    ranks: CONFIG.rules.ranks, rankMult: CONFIG.rules.rankMult, flashRank: fx.flashRank,
    diveName: id => DIVE_NAME[id] || id, reducedMotion: motionReduced, padHints: lastInput === 'pad', touchHints: lastInput === 'touch',
  });
  if (showCoach) { const c = coachParts(); drawCoachCard(g, { step: coach.step, total: COACH_TOTAL, parts: c.parts, sub: c.sub, t: coach.t, still: motionReduced }); }
}

let acc = 0, last = performance.now(), fps = 60, fpsFrames = 0, fpsT = last;
function frame(now) {
  const dt = Math.min(100, now - last); last = now;
  acc += dt;
  let n = 0;
  while (acc >= 1000 / 60 && n < 5) { step(); acc -= 1000 / 60; n++; }
  if (n === 5) acc = 0;
  // The lights go on behind the title and the result; a paused table and the rules sheet stand still.
  if (needsDraw || !(paused || mode === 'howto')) { needsDraw = false; draw(); }
  fpsFrames++;
  if (now - fpsT > 500) { fps = Math.round(fpsFrames * 1000 / (now - fpsT)); fpsFrames = 0; fpsT = now; }
  requestAnimationFrame(frame);
}

// ---------- preloader ----------
async function preload() {
  const steps = [
    ['Painting the table…', () => { resize(); renderer.bake(pixelScale); baked = true; }],
    ['Polishing the brass…', () => draw()],
    ['Tuning the bells…', () => {}],
    ['Flooding the ballast…', () => {}],
  ];
  for (let i = 0; i < steps.length; i++) {
    ui.loaderText.textContent = steps[i][0];
    steps[i][1]();
    ui.loaderBar.style.width = `${Math.round(((i + 1) / steps.length) * 100)}%`;
    await new Promise(r => setTimeout(r, 90));
  }
  ui.loader.classList.add('done');
  ui.start.disabled = false;
  showScreen('title');
}

// ---------- tuning panel (F2) ----------
function buildTune() {
  ui.tuneRows.innerHTML = '';
  for (const [path, label, min, max, stepV] of LEVERS) {
    const row = document.createElement('div'); row.className = 'tune-row';
    const id = 'tune-' + path.replace(/\./g, '-');
    const lab = document.createElement('label'); lab.htmlFor = id; lab.textContent = label;
    const out = document.createElement('output');
    const input = Object.assign(document.createElement('input'), { type: 'range', id, min, max, step: stepV });
    input.value = getPath(CONFIG, path);
    out.textContent = (+input.value).toString();
    input.addEventListener('input', () => {
      applyOverrides(CONFIG, { [path]: +input.value });
      needsDraw = true;
      out.textContent = input.value;
      if (+input.value === getPath(DEFAULTS, path)) delete tuneOverrides[path]; else tuneOverrides[path] = +input.value;
      store.set('tune', tuneOverrides);
      ui.tuneStatus.textContent = 'saved';
    });
    row.append(lab, out, input);
    ui.tuneRows.append(row);
  }
}
function toggleTune() {
  if (ui.tune.hidden) { buildTune(); ui.tune.hidden = false; } else { if (ui.tune.contains(document.activeElement)) document.activeElement.blur(); ui.tune.hidden = true; }
}
ui.tuneCopy.addEventListener('click', async () => {
  const all = Object.fromEntries(LEVERS.map(([p]) => [p, getPath(CONFIG, p)]));
  const text = `Brine and Brass tuning\n${JSON.stringify(all, null, 2)}\n?tune=${Object.entries(tuneOverrides).map(([p, v]) => `${p}:${v}`).join(',')}`;
  try { await navigator.clipboard.writeText(text); ui.tuneStatus.textContent = 'copied'; } catch { console.log(text); ui.tuneStatus.textContent = 'printed to console'; }
});
ui.tuneReset.addEventListener('click', () => {
  applyOverrides(CONFIG, Object.fromEntries(LEVERS.map(([p]) => [p, getPath(DEFAULTS, p)])));
  tuneOverrides = {}; store.del('tune'); buildTune(); needsDraw = true; ui.tuneStatus.textContent = 'defaults restored';
});

// ---------- test hook ----------
function phaseName() {
  if (mode === 'loading') return 'loading';
  if (mode === 'play') return game.phase === 'over' ? (game.harbourMaster ? 'win' : 'loss') : 'playing';
  if (mode === 'result') return fx.lastGameOver?.harbourMaster ? 'win' : 'loss';
  return 'ready';
}
function finite(...v) { return v.every(Number.isFinite); }
window.__omGame = {
  getState() {
    const b = world.ball;
    return JSON.parse(JSON.stringify({
      phase: phaseName(), mode, paused, result: mode === 'result' || game.phase === 'over' ? (game.harbourMaster ? 'win' : 'loss') : null,
      selfId: 'player', players: { player: { connected: true, x: b.mode === 'none' ? 0 : b.x / 10, z: b.mode === 'none' ? 0 : b.y / 10 } },
      ballBody: { x: b.x, y: b.y, vx: b.vx, vy: b.vy, mode: b.mode },
      flippers: Object.fromEntries(Object.entries(world.flippers).map(([id, f]) => [id, { angle: f.angle, up: f.up }])),
      plunger: world.plunger, drops: world.drops,
      score: game.score, ball: game.ball, balls: game.balls, rank: game.rank, rankName: game.rankName, mult: game.mult,
      dive: game.dive, divesDone: game.divesDone, tilt: game.tilt, ballSave: game.ballSave, gamePhase: game.phase,
      lanes: game.lanes, best, message: currentMessage().text, rules: CONFIG,
    }));
  },
  getStats() { return { fps, tick: frameCount, entities: 1 + TABLE.bumpers.length + TABLE.flippers.length, drawCalls: 0, triangles: 0, worldFrame: world.frame, coach: { step: coach.step, total: COACH_TOTAL, marks: coachMarks.length }, motionReduced, shake: fx.shake, lastInput }; },
  sendAction(a = {}) {
    audio.unlock();
    switch (a.type) {
      case 'start': if (mode !== 'play') startPlay(); return true;
      case 'flip': actionHeld[a.side === 'right' ? 'right' : 'left'] = a.down !== false; if (a.down !== false && mode === 'play') { handleInput(game, a.side === 'right' ? 'flipR' : 'flipL'); coachFlip(a.side === 'right' ? 'right' : 'left'); } return true;
      case 'plunger': actionHeld.plunger = !!a.down; return true;
      case 'launch': {
        if (mode !== 'play') startPlay();
        const c = Math.max(0.05, Math.min(1, a.charge ?? 0.85));
        actionHeld.plunger = true; plungerReleaseAt = Math.max(2, Math.round(c * CONFIG.physics.plunger.chargeTime * 60));
        return true;
      }
      case 'nudge': nudgeQueue.push(a.dir || 'up'); return true;
      case 'pause': if (mode === 'play') setPaused(!paused); return true;
      // Android Back: closes what is open and answers true, or answers false so the app steps aside.
      // During play it pauses; a second Back while paused leaves the game paused in the background.
      case 'back':
        if (!ui.tune.hidden) { toggleTune(); return true; }
        if (mode === 'play') { if (paused) return false; setPaused(true); return true; }
        if (mode === 'howto') { audio.play('uiMove'); showScreen('title'); return true; }
        if (mode === 'result') { toTitle(); return true; }
        return false;
      // Feeds synthetic table events through the real rules (for scripted screenshots of dives and rank-ups).
      case 'tableEvent': {
        if (mode !== 'play') return false;
        const list = Array.isArray(a.events) ? a.events : a.event ? [a.event] : [];
        for (let n = 0; n < Math.max(1, Math.min(100, a.repeat ?? 1)); n++) {
          for (const e of list) { if (!e?.type) continue; const ev = { x: TABLE.w / 2, y: TABLE.h / 2, ...e }; handleEvent(game, ev); onPhysicsEvent(ev); drainOut(); }
        }
        return true;
      }
      default: return false;
    }
  },
  runSelfTests() {
    const out = {};
    const t0 = performance.now();
    const r = runLaunchBatch({ launches: 60, seed: 20261201, maxFramesPerBall: 2400, cfg: CONFIG.physics, table: TABLE });
    const ms = Math.round(performance.now() - t0);
    const sum = `${r.launches} launches, ${r.frames} frames, ${r.drains} drains, ${ms} ms`;
    out.physicsContainment = { pass: r.escapes === 0 && r.nonFinite === 0, detail: `escapes ${r.escapes}, nonFinite ${r.nonFinite}; ${sum}` };
    out.physicsNoTunnel = { pass: r.tunnels === 0 && r.flipperTunnels === 0, detail: `wall tunnels ${r.tunnels}, flipper tunnels ${r.flipperTunnels}` };
    out.physicsEnergyBounded = { pass: r.energyViolations === 0 && r.speedViolations === 0 && r.maxSpeed <= CONFIG.physics.maxSpeed + 1e-6, detail: `energy ${r.energyViolations}, speed ${r.speedViolations}, max ${Math.round(r.maxSpeed)} px/s` };
    out.physicsDrainDetected = { pass: r.undetectedDrains === 0 && r.duplicateDrains === 0 && r.drains > 0, detail: `drains ${r.drains}, undetected ${r.undetectedDrains}, duplicate ${r.duplicateDrains}, stuck ${r.stuck}` };
    out.physicsBatchOk = { pass: batchOk(r), detail: 'batchOk over the same run' };
    const rules = runRulesChecks();
    for (const [name, v] of Object.entries(rules)) out['rules_' + name] = { pass: !!v.pass, detail: String(v.detail ?? '') };
    const b = world.ball;
    out.liveWorldFinite = { pass: finite(b.x, b.y, b.vx, b.vy) && Math.hypot(b.vx, b.vy) <= CONFIG.physics.maxSpeed + 1e-6, detail: `ball ${b.mode} at ${b.x.toFixed(1)},${b.y.toFixed(1)}` };
    const aspect = canvas.width / canvas.height;
    out.stageLetterboxed = { pass: Math.abs(aspect - STAGE.w / STAGE.h) < 0.01, detail: `canvas ${canvas.width}x${canvas.height}` };
    out.screenFlow = { pass: ['title', 'howto', 'play', 'result'].includes(mode) && ui.start.disabled === false, detail: `mode ${mode}, phase ${phaseName()}` };
    return out;
  },
};

// ---------- boot ----------
setMuted(!!store.get('muted', false));
setMotion(motionReduced, false);
document.body.classList.toggle('touch', lastInput === 'touch');
resize();
requestAnimationFrame(frame);
preload().then(() => { if (params.has('autostart')) startPlay(); });
