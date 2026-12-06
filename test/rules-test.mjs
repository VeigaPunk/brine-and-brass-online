// Brine and Brass — rules lane CLI check.
// Usage: node test/rules-test.mjs
// Prints every scripted rule check, then runs a long deterministic synthetic game and asserts:
//   - money/score is finite, never decreases, and matches the sum of emitted score events
//   - the game ends 'over' after exactly three unsaved drains (with one saved drain before them)
// Exits 1 if anything fails.

import { CONFIG } from '../src/config.js';
import { createGame, startGame, handleEvent, handleInput, tick } from '../src/rules.js';
import { runRulesChecks } from '../src/rules-check.js';

function ev(type, extra) {
  const e = { type, x: 210, y: 200 };
  if (extra) Object.assign(e, extra);
  return e;
}

function runLongGame() {
  const cfg = JSON.parse(JSON.stringify(CONFIG.rules));
  cfg.balls = 3;
  cfg.ballSaveSec = 8;
  cfg.diveTimeSec = 40;
  cfg.tilt = { perNudge: 1, decayPerSec: 0.45, warnAt: 2, tiltAt: 3.2 };
  cfg.ranks = ['Deckhand', 'Rigger', 'Diver', 'Bosun', 'Captain', 'Harbour Master'];
  cfg.rankMult = [1, 2, 3, 4, 6, 10];

  const game = createGame(cfg);
  startGame(game);
  game.out.length = 0;

  // Deterministic xorshift32 PRNG (the rules module itself never uses randomness).
  let seed = 0x2f6e2b1d;
  function rnd() {
    seed ^= seed << 13;
    seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed >>>= 0;
    return seed / 4294967296;
  }

  let expectedScore = 0; // sum of every emitted score entry
  let lastScore = game.score;
  let finite = true;
  let nonDecreasing = true;
  let scoreMatches = true;
  let ballLostCount = 0;
  let savedCount = 0;
  let gameOverCount = 0;
  let scoreEvents = 0;
  let liveEvents = 0;
  let messagesOk = true;

  function harvest() {
    for (let i = 0; i < game.out.length; i++) {
      const o = game.out[i];
      if (o.type === 'score') {
        scoreEvents++;
        if (!Number.isFinite(o.points) || o.points <= 0) finite = false;
        else expectedScore += o.points;
      } else if (o.type === 'ballLost') {
        ballLostCount++;
      } else if (o.type === 'ballSaved') {
        savedCount++;
      } else if (o.type === 'gameOver') {
        gameOverCount++;
      } else if (o.type === 'message') {
        // Panel line is 22 columns and all text is uppercase.
        if (typeof o.text !== 'string' || o.text.length === 0 || o.text.length > 22
          || o.text !== o.text.toUpperCase()) messagesOk = false;
      }
    }
    game.out.length = 0;
    if (!Number.isFinite(game.score) || !Number.isFinite(expectedScore)) finite = false;
    if (game.score !== expectedScore) scoreMatches = false;
    if (game.score < lastScore) nonDecreasing = false;
    lastScore = game.score;
  }

  function emitRandomEvent() {
    const r = rnd();
    if (r < 0.24) {
      handleEvent(game, ev('bumper', { id: ['bump1', 'bump2', 'bump3'][Math.floor(rnd() * 3)] }));
    } else if (r < 0.38) {
      handleEvent(game, ev('sling', { id: rnd() < 0.5 ? 'slingL' : 'slingR' }));
    } else if (r < 0.54) {
      const ids = ['laneA', 'laneB', 'laneC', 'inlaneL', 'inlaneR', 'outlaneL', 'outlaneR'];
      handleEvent(game, ev('rollover', { id: ids[Math.floor(rnd() * ids.length)] }));
    } else if (r < 0.68) {
      handleEvent(game, ev('drop', { id: ['drop1', 'drop2', 'drop3'][Math.floor(rnd() * 3)], bank: 'wreck' }));
    } else if (r < 0.80) {
      handleEvent(game, ev('spinner', { id: 'winch' }));
    } else if (r < 0.88) {
      handleEvent(game, ev('rampMade', { id: rnd() < 0.5 ? 'rampL' : 'rampR' }));
    } else if (r < 0.93) {
      handleEvent(game, ev('rampEnter', { id: 'rampL' }));
    } else if (r < 0.97) {
      handleEvent(game, ev('sinkEnter', { id: 'bell' }));
    } else {
      handleEvent(game, ev('wall', { speed: 300 }));
    }
  }

  const total = 5000;
  const drains = [
    { at: 350, saved: true },   // inside ball 1's save window -> returned
    { at: 1600, saved: false }, // ball 1 lost
    { at: 3200, saved: false }, // ball 2 lost
    { at: 4700, saved: false }, // ball 3 lost -> game over
  ];
  let drainIndex = 0;

  for (let i = 1; i <= total; i++) {
    if (game.phase === 'ready') {
      handleEvent(game, ev('launch', { speed: 1500 }));
      harvest();
    }

    if (drainIndex < drains.length && i === drains[drainIndex].at) {
      const drain = drains[drainIndex++];
      if (game.phase === 'live') {
        if (!drain.saved) {
          // Burn the remaining ball-save window so the drain is a real loss.
          tick(game, cfg.ballSaveSec + 0.5);
          harvest();
        }
        handleEvent(game, ev('drain'));
        harvest();
        if (game.phase === 'ballOver') {
          tick(game, 2.05);
          harvest();
        }
      }
      continue;
    }

    if (game.phase === 'live') {
      if (i % 97 === 0) {
        handleInput(game, (i / 97) % 2 === 0 ? 'flipL' : 'flipR');
        harvest();
      }
      emitRandomEvent();
      harvest();
      liveEvents++;
      tick(game, 1 / 60);
      harvest();
    } else {
      tick(game, 1 / 60);
      harvest();
    }
  }

  if (game.phase === 'ballOver') {
    tick(game, 2.05);
    harvest();
  }

  const pass = finite
    && nonDecreasing
    && scoreMatches
    && game.phase === 'over'
    && game.ball === 3
    && ballLostCount === 3
    && savedCount === 1
    && gameOverCount === 1
    && scoreEvents > 0
    && liveEvents > 0
    && messagesOk
    && game.score > 0;

  return {
    pass,
    detail: 'events=' + total
      + ' live=' + liveEvents
      + ' scoreEvents=' + scoreEvents
      + ' score=' + game.score
      + ' phase=' + game.phase
      + ' ball=' + game.ball
      + ' lost=' + ballLostCount
      + ' saved=' + savedCount
      + ' gameOver=' + gameOverCount
      + ' scoreMatch=' + scoreMatches
      + ' monotonic=' + nonDecreasing
      + ' messages=' + messagesOk
      + ' finite=' + finite,
  };
}

// Liveness: an idle player (launch, never flip, ball drains straight down 2.5 s after every
// launch, always inside the 8 s save window) must still reach game over in bounded time, and
// each ball may be saved at most once.
function runIdleGame() {
  const cfg = JSON.parse(JSON.stringify(CONFIG.rules));
  cfg.balls = 3;
  cfg.ballSaveSec = 8;
  const game = createGame(cfg);
  startGame(game);
  game.out.length = 0;
  const savesPerBall = {};
  let lost = 0;
  let liveFor = 0;
  let frames = 0;
  const LIMIT = 60 * 120; // two minutes of 60 Hz frames
  for (; frames < LIMIT && game.phase !== 'over'; frames++) {
    if (game.phase === 'ready') { handleEvent(game, ev('launch', { speed: 1200 })); liveFor = 0; }
    if (game.phase === 'live' && (liveFor += 1 / 60) >= 2.5) handleEvent(game, ev('drain'));
    tick(game, 1 / 60);
    for (const o of game.out) {
      if (o.type === 'ballSaved') savesPerBall[game.ball] = (savesPerBall[game.ball] || 0) + 1;
      if (o.type === 'ballLost') lost++;
    }
    game.out.length = 0;
  }
  const maxSaves = Math.max(0, ...Object.values(savesPerBall));
  const pass = game.phase === 'over' && lost === 3 && maxSaves === 1;
  return {
    pass,
    detail: 'phase=' + game.phase + ' frames=' + frames + ' (' + (frames / 60).toFixed(1) + ' s)'
      + ' lost=' + lost + ' savesPerBall=' + JSON.stringify(savesPerBall),
  };
}

const results = runRulesChecks();
let failures = 0;
const names = Object.keys(results);
for (let i = 0; i < names.length; i++) {
  const name = names[i];
  const entry = results[name];
  const ok = !!entry && entry.pass === true;
  if (!ok) failures++;
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + ': ' + (entry ? entry.detail : 'missing'));
}

const longGame = runLongGame();
if (!longGame.pass) failures++;
console.log((longGame.pass ? 'PASS' : 'FAIL') + ' longGame: ' + longGame.detail);

const idleGame = runIdleGame();
if (!idleGame.pass) failures++;
console.log((idleGame.pass ? 'PASS' : 'FAIL') + ' idleGameEnds: ' + idleGame.detail);

const totalChecks = names.length + 2;
console.log('RESULT ' + (totalChecks - failures) + '/' + totalChecks + ' checks passed');

if (failures > 0) process.exitCode = 1;
