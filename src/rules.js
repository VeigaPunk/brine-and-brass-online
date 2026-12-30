// Brine and Brass — rules engine (lane R).
// Pure, deterministic, DOM-free: no document/window, no Math.random, no Date.now.
// Every tuning lever is read from the live rules config at use time. createGame() remembers the
// exact cfg object it was handed (CONFIG.rules in the game), so the F2 tuning panel takes effect
// immediately; it is not copied into module constants.
//
// Bonus rule (locked here): at the end of a ball that is not tilted, the end-of-ball bonus is
//   bonus = 1000 * (dives completed on this ball + 1) * rankMult[rank] + 100 * bumper hits on this ball
// and is added to the score with a coordinate-free `score` output.
//
// Lane offer rule: the three top lanes always show three consecutive DIVES entries in DIVES
// order, starting at `offerOffset`. Completing a dive advances the offset by one (the next deal);
// failing a dive leaves the offer untouched.

import { CONFIG } from './config.js';

export const DIVES = [
  { id: 'wreck', name: 'Wreck Survey', goal: 'Knock down the wreck targets 3 times', event: 'dropBank', target: 3 },
  { id: 'winch', name: 'Winch Line', goal: 'Spin the winch 25 times', event: 'spinner', target: 25 },
  { id: 'cargo', name: 'Cargo Haul', goal: 'Make 3 ramp shots', event: 'rampMade', target: 3 },
  { id: 'pressure', name: 'Pressure Test', goal: 'Hit the pop bumpers 15 times', event: 'bumper', target: 15 },
  { id: 'bell', name: 'Bell Recovery', goal: 'Lock the Diving Bell 2 times', event: 'sinkEnter', target: 2 },
];

const LANE_IDS = ['laneA', 'laneB', 'laneC'];
const DROP_IDS = ['drop1', 'drop2', 'drop3'];
const LAMP_IDS = [
  'laneA', 'laneB', 'laneC', 'bump1', 'bump2', 'bump3', 'drop1', 'drop2', 'drop3',
  'rampL', 'rampR', 'winch', 'bell', 'inlaneL', 'inlaneR', 'outlaneL', 'outlaneR',
  'dive', 'save', 'rank0', 'rank1', 'rank2', 'rank3', 'rank4', 'rank5',
];
const DIVE_LIGHTS = {
  wreck: ['drop1', 'drop2', 'drop3'],
  winch: ['winch'],
  cargo: ['rampL', 'rampR'],
  pressure: ['bump1', 'bump2', 'bump3'],
  bell: ['bell'],
};
const DIVE_SHORT = { wreck: 'WRECK', winch: 'WINCH', cargo: 'CARGO', pressure: 'PRESSURE', bell: 'BELL' };

const FLASH_SEC = 0.5;      // inlane/outlane lamp hold after their rollover
const BALL_OVER_SEC = 2.0;  // pause between losing a ball and the next serve / game over
const MAX_RANK = 5;         // Deckhand .. Harbour Master
const MAX_MSG = 22;         // dot-matrix message line: the panel shows 22 columns

// The live rules config handed to createGame. A WeakMap keeps the game shape clean and still lets
// startGame/handleEvent/tick read the exact live object (tuning panel edits included).
const configs = new WeakMap();

function cfgOf(game) {
  return configs.get(game) || CONFIG.rules;
}

function diveDef(id) {
  for (let i = 0; i < DIVES.length; i++) if (DIVES[i].id === id) return DIVES[i];
  return null;
}

function clampInt(value, min, max, fallback) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function maxRankIndex(cfg) {
  const rm = Array.isArray(cfg.rankMult) ? cfg.rankMult.length - 1 : MAX_RANK;
  const rn = Array.isArray(cfg.ranks) ? cfg.ranks.length - 1 : MAX_RANK;
  return Math.max(0, Math.min(MAX_RANK, rm, rn));
}

function syncRank(game, cfg) {
  const max = maxRankIndex(cfg);
  let rank = Math.floor(Number(game.rank));
  if (!Number.isFinite(rank) || rank < 0) rank = 0;
  if (rank > max) rank = max;
  game.rank = rank;
  const ranks = Array.isArray(cfg.ranks) ? cfg.ranks : [];
  game.rankName = ranks[rank] != null ? String(ranks[rank]) : 'Rank ' + rank;
  const mults = Array.isArray(cfg.rankMult) ? cfg.rankMult : [];
  const m = Number(mults[rank]);
  game.mult = Number.isFinite(m) && m > 0 ? m : 1;
}

function buildOffer(game) {
  const offer = [];
  for (let i = 0; i < 3; i++) offer.push(DIVES[(game.offerOffset + i) % DIVES.length].id);
  game.lanes.offer = offer;
}

function resetDropsState(game) {
  game.drops = { drop1: false, drop2: false, drop3: false };
}

function resetFlash(game) {
  game.flash = { inlaneL: 0, inlaneR: 0, outlaneL: 0, outlaneR: 0 };
}

function pushMessage(game, text, sec) {
  const t = String(text != null ? text : '').toUpperCase().slice(0, MAX_MSG);
  if (!t) return;
  const s = Number.isFinite(sec) && sec > 0 ? sec : 1.4;
  game.out.push({ type: 'message', text: t, sec: s });
}

function addPoints(game, points, x, y) {
  const p = Math.round(Number(points));
  if (!Number.isFinite(p) || p <= 0) return 0;
  game.score += p;
  const entry = { type: 'score', points: p };
  if (Number.isFinite(x)) entry.x = x;
  if (Number.isFinite(y)) entry.y = y;
  game.out.push(entry);
  return p;
}

// Every table award is base * rankMult[rank], with the multiplier read live.
function award(game, cfg, base, x, y) {
  const b = Number(base);
  if (!Number.isFinite(b) || b <= 0) return 0;
  return addPoints(game, b * game.mult, x, y);
}

// Recompute the lamp states from the game state. Called after every event, input and tick so the
// renderer always sees a consistent board.
function refreshLights(game, cfg) {
  const lights = game.lights || (game.lights = {});
  for (let i = 0; i < LAMP_IDS.length; i++) lights[LAMP_IDS[i]] = 'off';

  // Top lanes: lit lanes solid; with no dive the cursor lane blinks the mission it offers.
  const lit = game.lanes && Array.isArray(game.lanes.lit) ? game.lanes.lit : [false, false, false];
  for (let i = 0; i < 3; i++) if (lit[i]) lights[LANE_IDS[i]] = 'on';
  if (!game.dive && game.lanes) {
    const cursor = clampInt(game.lanes.cursor, 0, 2, 0);
    lights[LANE_IDS[cursor]] = 'blink';
  }

  // A running dive blinks its own target lamps; the dive lamp fast-blinks.
  if (game.dive) {
    lights.dive = 'fast';
    const own = DIVE_LIGHTS[game.dive.id];
    if (own) for (let i = 0; i < own.length; i++) lights[own[i]] = 'blink';
  }

  // Rank ladder: reached ranks on, the next rank blinks while a dive is in progress.
  const rank = Math.max(0, Math.min(MAX_RANK, Math.floor(Number(game.rank)) || 0));
  for (let i = 0; i <= rank; i++) lights['rank' + i] = 'on';
  if (game.dive && rank < MAX_RANK) lights['rank' + (rank + 1)] = 'blink';

  // Ball save: slow blink with plenty of time, fast under two seconds.
  if (game.ballSave > 2) lights.save = 'blink';
  else if (game.ballSave > 0) lights.save = 'fast';

  // Inlane/outlane rollovers flash solid for FLASH_SEC.
  if (game.flash) {
    for (const id in game.flash) {
      if (game.flash[id] > 0 && lights[id] !== undefined) lights[id] = 'on';
    }
  }
}

export function createGame(cfg) {
  const rules = cfg || CONFIG.rules;
  const game = {
    phase: 'attract',
    score: 0,
    ball: 1,
    balls: clampInt(rules.balls, 1, 9, 3),
    rank: 0,
    rankName: '',
    mult: 1,
    dive: null,
    divesDone: 0,
    harbourMaster: false,
    lanes: { lit: [false, false, false], cursor: 0, offer: [] },
    bankHits: 0,
    tilt: { meter: 0, warned: false, tilted: false },
    ballSave: 0,
    bonus: 0,
    lights: {},
    out: [],
    best: 0,
    // Internal bookkeeping (not part of the frozen contract's named surface).
    offerOffset: 0,
    drops: { drop1: false, drop2: false, drop3: false },
    flash: { inlaneL: 0, inlaneR: 0, outlaneL: 0, outlaneR: 0 },
    ballLaunched: false,
    ballDives: 0,
    ballBumpers: 0,
    overTimer: 0,
  };
  configs.set(game, rules);
  syncRank(game, rules);
  buildOffer(game);
  resetFlash(game);
  refreshLights(game, rules);
  return game;
}

export function startGame(game) {
  if (!game) return;
  const cfg = cfgOf(game);
  game.phase = 'ready';
  game.score = 0;
  game.ball = 1;
  game.balls = clampInt(cfg.balls, 1, 9, 3);
  game.rank = 0;
  game.divesDone = 0;
  game.harbourMaster = false;
  game.dive = null;
  game.bankHits = 0;
  game.tilt = { meter: 0, warned: false, tilted: false };
  game.ballSave = 0;
  game.bonus = 0;
  game.offerOffset = 0;
  buildOffer(game);
  game.lanes.lit = [false, false, false];
  game.lanes.cursor = 0;
  resetDropsState(game);
  resetFlash(game);
  game.ballLaunched = false;
  game.ballDives = 0;
  game.ballBumpers = 0;
  game.overTimer = 0;
  game.out.length = 0;
  syncRank(game, cfg);
  game.out.push({ type: 'flippers', enabled: true });
  game.out.push({ type: 'serve', ball: game.ball });
  pushMessage(game, 'BALL 1', 1.6);
  refreshLights(game, cfg);
}

export function handleInput(game, kind) {
  if (!game) return;
  const cfg = cfgOf(game);
  if (game.phase !== 'ready' && game.phase !== 'live') return;
  if (game.tilt.tilted) return;
  if (kind !== 'flipL' && kind !== 'flipR') return;

  const step = kind === 'flipL' ? 2 : 1; // -1 mod 3
  game.lanes.cursor = (game.lanes.cursor + step) % 3;
  const cursor = game.lanes.cursor;
  const diveId = game.lanes.offer[cursor];
  const def = diveDef(diveId);
  game.out.push({ type: 'laneChange', cursor, lane: LANE_IDS[cursor], dive: diveId });
  // While a dive runs the top lanes show only their lit state, so rotate silently; otherwise the
  // cursor lane advertises the mission it will start when rolled through.
  if (def && !game.dive) pushMessage(game, 'LIT: ' + def.name, 1.4);
  refreshLights(game, cfg);
}

export function handleEvent(game, ev) {
  if (!game || !ev || typeof ev.type !== 'string') return;
  const cfg = cfgOf(game);
  if (game.phase === 'attract' || game.phase === 'over') return;

  const type = ev.type;

  // A drain is processed even when tilted (the ball must still be lost).
  if (type === 'drain') {
    onDrain(game, cfg);
    refreshLights(game, cfg);
    return;
  }

  if (game.phase === 'ballOver') return;
  syncRank(game, cfg);

  if (type === 'launch') {
    onLaunch(game, cfg);
    refreshLights(game, cfg);
    return;
  }

  // The ball only scores while it is in play.
  if (game.phase !== 'live') {
    refreshLights(game, cfg);
    return;
  }

  // Tilt kills scoring and mission progress; the drain above still ends the ball.
  if (game.tilt.tilted) {
    refreshLights(game, cfg);
    return;
  }

  switch (type) {
    case 'bumper':
      game.ballBumpers++;
      award(game, cfg, cfg.scores && cfg.scores.bumper, ev.x, ev.y);
      progressDive(game, cfg, 'bumper', ev.x, ev.y);
      break;
    case 'sling':
      award(game, cfg, cfg.scores && cfg.scores.sling, ev.x, ev.y);
      break;
    case 'drop':
      onDrop(game, cfg, ev);
      break;
    case 'spinner':
      award(game, cfg, cfg.scores && cfg.scores.spinner, ev.x, ev.y);
      progressDive(game, cfg, 'spinner', ev.x, ev.y);
      break;
    case 'rampMade':
      award(game, cfg, cfg.scores && cfg.scores.ramp, ev.x, ev.y);
      progressDive(game, cfg, 'rampMade', ev.x, ev.y);
      break;
    case 'sinkEnter':
      award(game, cfg, cfg.scores && cfg.scores.sink, ev.x, ev.y);
      progressDive(game, cfg, 'sinkEnter', ev.x, ev.y);
      break;
    case 'rollover':
      onRollover(game, cfg, ev);
      break;
    case 'nudge':
      onNudge(game, cfg);
      break;
    // 'flip', 'flipperHit', 'wall', 'rubber', 'rampEnter', 'rampFail', 'sinkEject' score nothing.
    default:
      break;
  }

  refreshLights(game, cfg);
}

export function tick(game, dt) {
  if (!game) return;
  const cfg = cfgOf(game);
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

  if (game.phase === 'attract' || game.phase === 'over') {
    refreshLights(game, cfg);
    return;
  }

  syncRank(game, cfg);

  if (step > 0) {
    if (game.ballSave > 0) game.ballSave = Math.max(0, game.ballSave - step);

    // A dive clock only runs while the ball is actually in play; it pauses in 'ready'
    // (including the pause after a ball-save return) and 'ballOver'.
    if (game.dive && game.phase === 'live') {
      game.dive.timeLeft -= step;
      if (game.dive.timeLeft <= 0) failDive(game, cfg);
    }

    const tiltCfg = cfg.tilt || {};
    if (game.tilt.meter > 0) {
      const decay = Number(tiltCfg.decayPerSec);
      game.tilt.meter = Math.max(0, game.tilt.meter - (Number.isFinite(decay) && decay > 0 ? decay : 0) * step);
      const warnAt = tiltWarnAt(tiltCfg);
      if (!Number.isFinite(warnAt) || game.tilt.meter < warnAt) game.tilt.warned = false;
    }

    if (game.flash) {
      for (const id in game.flash) {
        if (game.flash[id] > 0) game.flash[id] = Math.max(0, game.flash[id] - step);
      }
    }

    if (game.phase === 'ballOver') {
      game.overTimer -= step;
      if (game.overTimer <= 0) {
        game.overTimer = 0;
        advanceBall(game, cfg);
      }
    }
  }

  refreshLights(game, cfg);
}

// ---------------------------------------------------------------------------
// Event handlers (all called only from the guards in handleEvent).

function onLaunch(game, cfg) {
  if (game.phase !== 'ready') return;
  game.phase = 'live';
  if (!game.ballLaunched) {
    game.ballLaunched = true;
    const save = Number(cfg.ballSaveSec);
    game.ballSave = Number.isFinite(save) && save > 0 ? save : 0;
  }
}

function onDrain(game, cfg) {
  if (game.phase !== 'live' && game.phase !== 'ready') return;

  // Ball save is once per ball: the window opens on the ball's first launch only. ballLaunched
  // stays true through the save, so the relaunch does not re-arm it (advanceBall clears it).
  if (game.ballSave > 0 && !game.tilt.tilted) {
    game.ballSave = 0;
    game.phase = 'ready';
    game.out.push({ type: 'ballSaved' });
    pushMessage(game, 'BALL SAVED', 1.8);
    game.out.push({ type: 'serve', ball: game.ball });
    return;
  }

  loseBall(game, cfg);
}

function loseBall(game, cfg) {
  let bonus = 0;
  if (!game.tilt.tilted) {
    bonus = Math.round(1000 * (game.ballDives + 1) * game.mult + 100 * game.ballBumpers);
    if (!Number.isFinite(bonus) || bonus < 0) bonus = 0;
  }
  game.bonus = bonus;
  game.ballSave = 0;
  game.ballLaunched = false;
  game.dive = null;

  if (bonus > 0) addPoints(game, bonus);
  game.out.push({ type: 'ballLost', ball: game.ball, bonus });
  pushMessage(game, 'BALL LOST', 1.6);
  if (bonus > 0) pushMessage(game, 'BONUS ' + bonus, 1.6);

  game.phase = 'ballOver';
  game.overTimer = BALL_OVER_SEC;
}

function advanceBall(game, cfg) {
  if (game.ball >= game.balls) {
    finishGame(game, cfg);
    return;
  }
  game.ball++;
  game.phase = 'ready';
  game.dive = null;
  game.ballSave = 0;
  game.ballLaunched = false;
  game.ballDives = 0;
  game.ballBumpers = 0;
  game.bonus = 0;
  game.tilt.meter = 0;
  game.tilt.warned = false;
  game.tilt.tilted = false;
  game.lanes.lit = [false, false, false];
  resetFlash(game);
  game.out.push({ type: 'flippers', enabled: true });
  game.out.push({ type: 'serve', ball: game.ball });
  pushMessage(game, 'BALL ' + game.ball, 1.6);
}

function finishGame(game, cfg) {
  game.phase = 'over';
  game.dive = null;
  game.out.push({
    type: 'gameOver',
    score: game.score,
    rank: game.rank,
    rankName: game.rankName,
    harbourMaster: game.harbourMaster,
  });
  pushMessage(game, 'GAME OVER', 2.4);
  game.out.push({ type: 'lightShow', kind: 'gameOver' });
}

// Keep the DANGER threshold below the point where one nudge can also cross tiltAt.
export function tiltWarnAt(tiltCfg) {
  const warnAt = Number(tiltCfg.warnAt);
  const per = Number(tiltCfg.perNudge);
  const tiltAt = Number(tiltCfg.tiltAt);
  return Number.isFinite(tiltAt) && Number.isFinite(per) && per > 0 ? Math.min(warnAt, tiltAt - per) : warnAt;
}

function onNudge(game, cfg) {
  if (game.tilt.tilted) return;
  const tiltCfg = cfg.tilt || {};
  const per = Number(tiltCfg.perNudge);
  game.tilt.meter += Number.isFinite(per) && per > 0 ? per : 0;

  const warnAt = tiltWarnAt(tiltCfg);
  const tiltAt = Number(tiltCfg.tiltAt);

  if (!game.tilt.warned && Number.isFinite(warnAt) && warnAt > 0 && game.tilt.meter >= warnAt) {
    game.tilt.warned = true;
    game.out.push({ type: 'tiltWarn' });
    pushMessage(game, 'DANGER', 1.4);
  }

  if (Number.isFinite(tiltAt) && tiltAt > 0 && game.tilt.meter >= tiltAt) {
    game.tilt.tilted = true;
    game.ballSave = 0; // a tilted table forfeits the ball save
    game.out.push({ type: 'tilt' });
    game.out.push({ type: 'flippers', enabled: false });
    game.out.push({ type: 'lightShow', kind: 'tilt' });
    pushMessage(game, 'TILT', 2.2);
  }
}

function onRollover(game, cfg, ev) {
  const id = ev.id;

  const laneIdx = LANE_IDS.indexOf(id);
  if (laneIdx >= 0) {
    award(game, cfg, cfg.scores && cfg.scores.rollover, ev.x, ev.y);
    game.lanes.lit[laneIdx] = true;

    if (laneIdx === game.lanes.cursor && !game.dive) {
      startDive(game, cfg, game.lanes.offer[laneIdx]);
    }

    if (game.lanes.lit[0] && game.lanes.lit[1] && game.lanes.lit[2]) {
      award(game, cfg, cfg.scores && cfg.scores.laneSet, ev.x, ev.y);
      game.out.push({ type: 'laneSet' });
      pushMessage(game, 'LANE SET BONUS', 1.4);
      game.lanes.lit = [false, false, false];
    }
    return;
  }

  if (id === 'inlaneL' || id === 'inlaneR') {
    award(game, cfg, cfg.scores && cfg.scores.inlane, ev.x, ev.y);
    game.flash[id] = FLASH_SEC;
    return;
  }

  if (id === 'outlaneL' || id === 'outlaneR') {
    award(game, cfg, cfg.scores && cfg.scores.outlane, ev.x, ev.y);
    game.flash[id] = FLASH_SEC;
  }
}

function onDrop(game, cfg, ev) {
  const id = ev.id;
  if (DROP_IDS.indexOf(id) < 0) return;
  if (game.drops[id]) return; // already down this bank

  game.drops[id] = true;
  award(game, cfg, cfg.scores && cfg.scores.drop, ev.x, ev.y);

  if (game.drops.drop1 && game.drops.drop2 && game.drops.drop3) {
    resetDropsState(game);
    game.bankHits++;
    game.out.push({ type: 'dropBank', bank: 'wreck' });
    game.out.push({ type: 'resetDrops', bank: 'wreck' });
    award(game, cfg, cfg.scores && cfg.scores.dropBank, ev.x, ev.y);
    pushMessage(game, 'WRECK CLEARED', 1.4);
    progressDive(game, cfg, 'dropBank', ev.x, ev.y);
  }
}

function startDive(game, cfg, id) {
  const def = diveDef(id);
  if (!def) return;
  const limit = Number(cfg.diveTimeSec);
  game.dive = {
    id: def.id,
    name: def.name,
    goal: def.goal,
    progress: 0,
    target: def.target,
    timeLeft: Number.isFinite(limit) && limit > 0 ? limit : 0,
  };
  game.out.push({ type: 'diveStart', id: def.id, name: def.name, goal: def.goal });
  game.out.push({ type: 'lightShow', kind: 'dive' });
  pushMessage(game, 'DIVE: ' + def.name, 2.2);
}

function progressDive(game, cfg, event, x, y) {
  const dive = game.dive;
  if (!dive) return;
  const def = diveDef(dive.id);
  if (!def || def.event !== event) return;

  dive.progress++;
  award(game, cfg, cfg.scores && cfg.scores.dive, x, y);
  game.out.push({ type: 'diveProgress', id: dive.id, progress: dive.progress, target: dive.target });
  pushMessage(game, (DIVE_SHORT[dive.id] || dive.id) + ' ' + dive.progress + '/' + dive.target, 1.0);

  if (dive.progress >= dive.target) completeDive(game, cfg, x, y);
}

function completeDive(game, cfg, x, y) {
  const dive = game.dive;
  if (!dive) return;

  game.out.push({ type: 'diveComplete', id: dive.id });
  award(game, cfg, cfg.scores && cfg.scores.diveComplete, x, y);
  game.divesDone++;
  game.ballDives++;
  game.dive = null;

  // A completed dive deals the next mission set: the offset advances by one.
  game.offerOffset = (game.offerOffset + 1) % DIVES.length;
  buildOffer(game);
  game.lanes.lit = [false, false, false];

  const max = maxRankIndex(cfg);
  if (game.rank < max) {
    game.rank++;
    syncRank(game, cfg);
    game.out.push({ type: 'rankUp', rank: game.rank, name: game.rankName, mult: game.mult });
    game.out.push({ type: 'lightShow', kind: 'rankUp' });
    const promoted = 'PROMOTED: ' + game.rankName;
    // 'PROMOTED: HARBOUR MASTER' is 24 columns; the panel fits 22, so the top rank uses RANK:.
    pushMessage(game, promoted.length <= MAX_MSG ? promoted : 'RANK: ' + game.rankName, 2.4);

    if (game.rank === max && !game.harbourMaster) {
      game.harbourMaster = true;
      game.out.push({ type: 'harbourMaster' });
      award(game, cfg, cfg.scores && cfg.scores.harbourMaster, x, y);
      pushMessage(game, 'HARBOUR MASTER', 3.0);
      game.out.push({ type: 'lightShow', kind: 'harbourMaster' });
    }
  } else {
    pushMessage(game, 'DIVE COMPLETE', 1.5);
  }
}

function failDive(game, cfg) {
  const dive = game.dive;
  if (!dive) return;
  game.dive = null;
  game.out.push({ type: 'diveFailed', id: dive.id });
  pushMessage(game, 'DIVE FAILED', 1.6);
}
