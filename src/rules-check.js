// Brine and Brass — scripted rule checks (lane R).
// Pure and deterministic (Node and browser): no DOM, no Math.random, no Date.now.
// Each check drives the real rules module with synthetic physics events and tick calls and
// inspects the public game state plus the `game.out` queue.

import { CONFIG } from './config.js';
import { DIVES, createGame, startGame, handleEvent, handleInput, tick } from './rules.js';

const X = 210;
const Y = 200;

// The checks lock the structural numbers (balls, save window, dive timer, tilt ladder, ranks) to
// the values the design document froze, so a live F2 tuning pass cannot make the self-tests flaky.
// Score bases still come from the live CONFIG.rules.
function baseCfg(overrides) {
  const live = CONFIG && CONFIG.rules ? CONFIG.rules : {};
  const cfg = JSON.parse(JSON.stringify(live));
  cfg.balls = 3;
  cfg.ballSaveSec = 8;
  cfg.diveTimeSec = 40;
  cfg.tilt = { perNudge: 1, decayPerSec: 0.45, warnAt: 2, tiltAt: 3.2 };
  cfg.ranks = ['Deckhand', 'Rigger', 'Diver', 'Bosun', 'Captain', 'Harbour Master'];
  cfg.rankMult = [1, 2, 3, 4, 6, 10];
  if (overrides) Object.assign(cfg, overrides);
  return cfg;
}

function ev(type, extra) {
  const e = { type, x: X, y: Y };
  if (extra) Object.assign(e, extra);
  return e;
}

function find(game, type) {
  for (let i = 0; i < game.out.length; i++) if (game.out[i].type === type) return game.out[i];
  return null;
}

function count(game, type) {
  let n = 0;
  for (let i = 0; i < game.out.length; i++) if (game.out[i].type === type) n++;
  return n;
}

function clearOut(game) {
  game.out.length = 0;
}

function newGame(overrides) {
  const cfg = baseCfg(overrides);
  const game = createGame(cfg);
  startGame(game);
  clearOut(game); // drop startGame's serve/message; checks count their own outputs
  return { game, cfg };
}

function launch(game) {
  handleEvent(game, ev('launch', { speed: 1500 }));
}

function feedDropBank(game) {
  handleEvent(game, ev('drop', { id: 'drop1', bank: 'wreck' }));
  handleEvent(game, ev('drop', { id: 'drop2', bank: 'wreck' }));
  handleEvent(game, ev('drop', { id: 'drop3', bank: 'wreck' }));
}

// 1. A dive completes through the real event path and promotes exactly one rank.
function checkDiveCompletesAndPromotes() {
  const { game, cfg } = newGame();
  launch(game);
  handleEvent(game, ev('rollover', { id: 'laneA' }));
  const start = find(game, 'diveStart');
  const startOk = !!start && start.id === 'wreck' && !!game.dive && game.dive.progress === 0;

  clearOut(game);
  for (let bank = 0; bank < 3; bank++) feedDropBank(game);

  const complete = find(game, 'diveComplete');
  const rankUp = find(game, 'rankUp');
  const pass = startOk
    && !!complete && complete.id === 'wreck'
    && count(game, 'rankUp') === 1
    && game.rank === 1
    && game.divesDone === 1
    && game.dive === null
    && game.mult === cfg.rankMult[1]
    && !!rankUp && rankUp.rank === 1 && rankUp.mult === cfg.rankMult[1]
    && game.score > 0;
  return {
    pass,
    detail: 'start=' + (start ? start.id : 'none')
      + ' complete=' + (complete ? complete.id : 'none')
      + ' rank=' + game.rank + '/' + game.rankName
      + ' mult=' + game.mult
      + ' dives=' + game.divesDone
      + ' score=' + game.score,
  };
}

// 2. The rank multiplier applies to every award: the same bumper pays more after a promotion.
function checkRankRaisesScores() {
  const { game, cfg } = newGame();
  launch(game);

  clearOut(game);
  handleEvent(game, ev('bumper', { id: 'bump1' }));
  const low = find(game, 'score');
  const p0 = low ? low.points : -1;

  handleEvent(game, ev('rollover', { id: 'laneA' }));
  for (let bank = 0; bank < 3; bank++) feedDropBank(game);

  clearOut(game);
  handleEvent(game, ev('bumper', { id: 'bump1' }));
  const high = find(game, 'score');
  const p1 = high ? high.points : -1;

  const expected0 = Math.round(cfg.scores.bumper * cfg.rankMult[0]);
  const expected1 = Math.round(cfg.scores.bumper * cfg.rankMult[1]);
  const pass = game.rank === 1
    && game.mult === cfg.rankMult[1]
    && p0 === expected0
    && p1 === expected1;
  return {
    pass,
    detail: 'rank0=' + expected0 + ' got=' + p0
      + ' rank1=' + expected1 + ' got=' + p1
      + ' rank=' + game.rank + ' mult=' + game.mult,
  };
}

// 3. Lane change rotates the blinking lane and the lane it offers starts that dive.
function checkLaneChangeSelectsDive() {
  const { game } = newGame();
  launch(game);

  const offer = game.lanes.offer.slice();
  let offerOk = offer.length === 3 && new Set(offer).size === 3;
  for (let i = 0; i < offer.length; i++) {
    const defIndex = DIVES.findIndex(d => d.id === offer[i]);
    if (defIndex !== i) offerOk = false; // three consecutive DIVES entries in order
  }

  handleInput(game, 'flipL');
  const left = find(game, 'laneChange');
  const wrapOk = game.lanes.cursor === 2 && !!left && left.cursor === 2;
  handleInput(game, 'flipR');
  const backOk = game.lanes.cursor === 0;
  handleInput(game, 'flipR');
  const cursorOk = game.lanes.cursor === 1 && game.lanes.offer[1] === 'winch';

  clearOut(game);
  handleInput(game, 'flipL'); // cursor 1 -> 0, offers wreck
  const litMsg = find(game, 'message');
  const litOk = !!litMsg && litMsg.text === 'LIT: WRECK SURVEY';
  handleInput(game, 'flipR'); // restore cursor 1

  clearOut(game);
  handleEvent(game, ev('rollover', { id: 'laneB' }));
  const start = find(game, 'diveStart');

  clearOut(game);
  handleInput(game, 'flipL'); // cursor moves, but a dive is running: silent rotation
  const silentOk = !!find(game, 'laneChange') && !find(game, 'message');

  const pass = offerOk && wrapOk && backOk && cursorOk && litOk && silentOk
    && !!start && start.id === 'winch'
    && !!game.dive && game.dive.id === 'winch';
  return {
    pass,
    detail: 'offer=' + offer.join(',')
      + ' wrap=' + wrapOk + ' back=' + backOk
      + ' cursor=' + game.lanes.cursor
      + ' lit=' + (litMsg ? litMsg.text : 'none')
      + ' started=' + (start ? start.id : 'none')
      + ' silentWhileDive=' + silentOk,
  };
}

// 4. A dive that runs out its clock fails without a promotion and the offer does not advance.
function checkDiveTimerFails() {
  const { game, cfg } = newGame();
  launch(game);
  handleEvent(game, ev('rollover', { id: 'laneA' }));
  const offerBefore = game.lanes.offer[0];

  clearOut(game);
  tick(game, cfg.diveTimeSec + 0.1);

  const failed = find(game, 'diveFailed');
  const pass = !!failed && failed.id === 'wreck'
    && game.dive === null
    && game.rank === 0
    && game.divesDone === 0
    && game.lanes.offer[0] === offerBefore;
  return {
    pass,
    detail: 'failed=' + (failed ? failed.id : 'none')
      + ' rank=' + game.rank
      + ' dives=' + game.divesDone
      + ' offerAfter=' + game.lanes.offer[0]
      + ' time=' + cfg.diveTimeSec,
  };
}

// 5. Nudges fill the tilt meter; tilt kills flippers and scoring, cancels the save, and the
//    drain still ends the ball with no bonus. The next ball re-enables the flippers.
function checkTiltDisablesFlippers() {
  const { game, cfg } = newGame();
  launch(game);
  clearOut(game);

  const nudges = Math.max(1, Math.ceil(cfg.tilt.tiltAt / Math.max(cfg.tilt.perNudge, 0.001)));
  for (let i = 0; i < nudges; i++) handleEvent(game, ev('nudge', { dir: 'left' }));

  const warned = !!find(game, 'tiltWarn');
  const tiltedOut = !!find(game, 'tilt');
  const disabled = game.out.some(o => o.type === 'flippers' && o.enabled === false);
  const tilted = game.tilt.tilted === true;
  const saveCancelled = game.ballSave === 0;

  const scoreBefore = game.score;
  handleEvent(game, ev('bumper', { id: 'bump1' }));
  handleEvent(game, ev('spinner', { id: 'winch' }));
  const noScoreWhileTilted = game.score === scoreBefore;

  clearOut(game);
  handleEvent(game, ev('drain'));
  const lost = find(game, 'ballLost');
  const ballOverOk = game.phase === 'ballOver' && !!lost && lost.bonus === 0;

  tick(game, 2.05);
  const enabled = game.out.some(o => o.type === 'flippers' && o.enabled === true);
  const nextBallOk = game.phase === 'ready' && game.ball === 2 && enabled && game.tilt.tilted === false;

  const pass = warned && tiltedOut && disabled && tilted && saveCancelled
    && noScoreWhileTilted && ballOverOk && nextBallOk;
  return {
    pass,
    detail: 'nudges=' + nudges
      + ' warn=' + warned + ' tilt=' + tiltedOut
      + ' flippersOff=' + disabled + ' saveCancelled=' + saveCancelled
      + ' frozen=' + noScoreWhileTilted
      + ' ballOver=' + ballOverOk + ' nextBall=' + nextBallOk,
  };
}

// 6. A drain inside the ball-save window returns the same ball with a fresh serve, once per ball.
function checkBallSaveReturnsBall() {
  const { game } = newGame({ ballSaveSec: 5 });
  launch(game);
  const saveAtLaunch = game.ballSave === 5;
  handleEvent(game, ev('rollover', { id: 'laneA' })); // start the wreck dive
  tick(game, 1.0);
  const diveBefore = game.dive ? game.dive.timeLeft : -1;

  clearOut(game);
  handleEvent(game, ev('drain'));
  const saved = find(game, 'ballSaved');
  const serve = find(game, 'serve');
  const lost = find(game, 'ballLost');
  const returnedOk = game.phase === 'ready'
    && game.ball === 1
    && game.ballSave === 0
    && !!saved && !!serve && serve.ball === 1 && !lost
    && !!game.dive;

  // The dive clock must pause in 'ready' and resume on the next launch.
  tick(game, 5.0);
  const pausedOk = !!game.dive && game.dive.timeLeft === diveBefore;

  handleEvent(game, ev('launch', { speed: 1200 }));
  const notRearmed = game.phase === 'live' && game.ballSave === 0;
  tick(game, 0.5);
  const resumedOk = !!game.dive && game.dive.timeLeft < diveBefore;

  const pass = saveAtLaunch && returnedOk && notRearmed && pausedOk && resumedOk;
  return {
    pass,
    detail: 'saveAtLaunch=' + saveAtLaunch
      + ' returned=' + returnedOk
      + ' phase=' + game.phase + ' ball=' + game.ball
      + ' notRearmed=' + notRearmed
      + ' divePaused=' + pausedOk + ' diveResumed=' + resumedOk,
  };
}

// 7. Three unsaved drains end the game; the third ball triggers gameOver with the final score.
function checkThreeBallsEndGame() {
  const { game } = newGame({ balls: 3, ballSaveSec: 0 });
  let losses = 0;
  let serves = 0;
  let overs = 0;
  const phases = [];

  for (let b = 1; b <= 3; b++) {
    if (game.phase === 'ready') launch(game);
    clearOut(game);
    handleEvent(game, ev('drain'));
    losses += count(game, 'ballLost');
    tick(game, 2.05);
    serves += count(game, 'serve');
    overs += count(game, 'gameOver');
    phases.push(game.phase);
  }

  const gameOver = find(game, 'gameOver');
  const pass = game.phase === 'over'
    && game.ball === 3
    && losses === 3
    && serves === 2
    && overs === 1
    && !!gameOver
    && gameOver.score === game.score
    && gameOver.rank === game.rank
    && gameOver.harbourMaster === game.harbourMaster
    && Number.isFinite(game.score);
  return {
    pass,
    detail: 'phases=' + phases.join('>')
      + ' losses=' + losses + ' serves=' + serves + ' gameOver=' + overs
      + ' ball=' + game.ball + ' score=' + game.score,
  };
}

// 8. Five dive completions climb the full ladder, pay Harbour Master once, and the cap holds.
function checkHarbourMasterReachable() {
  const { game, cfg } = newGame();
  launch(game);
  clearOut(game);

  const chain = [
    ['wreck', () => { for (let i = 0; i < 3; i++) feedDropBank(game); }],
    ['winch', () => { for (let i = 0; i < 25; i++) handleEvent(game, ev('spinner', { id: 'winch' })); }],
    ['cargo', () => { for (let i = 0; i < 3; i++) handleEvent(game, ev('rampMade', { id: 'rampL' })); }],
    ['pressure', () => { for (let i = 0; i < 15; i++) handleEvent(game, ev('bumper', { id: 'bump1' })); }],
    ['bell', () => { for (let i = 0; i < 2; i++) handleEvent(game, ev('sinkEnter', { id: 'bell' })); }],
  ];

  const started = [];
  for (let i = 0; i < chain.length; i++) {
    handleEvent(game, ev('rollover', { id: 'laneA' }));
    started.push(game.dive ? game.dive.id : null);
    chain[i][1]();
  }

  const orderOk = started.every((id, i) => id === chain[i][0]);
  const rankUps = count(game, 'rankUp');
  const harbour = count(game, 'harbourMaster');
  const reachedDives = game.divesDone;
  const reached = orderOk
    && game.rank === 5
    && game.harbourMaster === true
    && game.mult === cfg.rankMult[5]
    && reachedDives === 5
    && rankUps === 5
    && harbour === 1;

  // One more completed dive at the cap: no extra rank, no second Harbour Master.
  clearOut(game);
  handleEvent(game, ev('rollover', { id: 'laneA' }));
  const extraStart = game.dive ? game.dive.id : null;
  for (let i = 0; i < 3; i++) feedDropBank(game);
  const capped = extraStart === 'wreck'
    && game.rank === 5
    && game.harbourMaster === true
    && count(game, 'rankUp') === 0
    && count(game, 'harbourMaster') === 0
    && count(game, 'diveComplete') === 1;

  const pass = reached && capped;
  return {
    pass,
    detail: 'started=' + started.join('>')
      + ' rank=' + game.rank + '/' + game.rankName
      + ' mult=' + game.mult
      + ' divesReached=' + reachedDives + ' divesAfterExtra=' + game.divesDone
      + ' rankUps=' + rankUps + ' harbour=' + harbour
      + ' capped=' + capped,
  };
}

// 9. Clearing the drop bank pays the bank, resets the targets, and the bank can be cleared again.
function checkDropBankResets() {
  const { game, cfg } = newGame();
  launch(game);
  clearOut(game);

  handleEvent(game, ev('drop', { id: 'drop1', bank: 'wreck' }));
  handleEvent(game, ev('drop', { id: 'drop2', bank: 'wreck' }));
  const earlyBank = count(game, 'dropBank');

  handleEvent(game, ev('drop', { id: 'drop3', bank: 'wreck' }));
  const bank = find(game, 'dropBank');
  const reset = find(game, 'resetDrops');
  const firstOk = earlyBank === 0
    && !!bank && bank.bank === 'wreck'
    && !!reset && reset.bank === 'wreck'
    && game.bankHits === 1
    && game.drops.drop1 === false
    && game.drops.drop2 === false
    && game.drops.drop3 === false;

  const expected = Math.round(
    (cfg.scores.drop * 3 + cfg.scores.dropBank) * cfg.rankMult[0]);
  const firstScore = game.score;
  const scoreOk = firstScore === expected;

  clearOut(game);
  feedDropBank(game);
  const againOk = count(game, 'dropBank') === 1
    && count(game, 'resetDrops') === 1
    && game.bankHits === 2;

  const pass = firstOk && scoreOk && againOk;
  return {
    pass,
    detail: 'bank=' + (bank ? bank.bank : 'none')
      + ' reset=' + (reset ? reset.bank : 'none')
      + ' bankHits=' + game.bankHits
      + ' firstScore=' + firstScore + '/' + expected
      + ' scoreAfterSecond=' + game.score
      + ' again=' + againOk,
  };
}

// A low tuned tilt threshold still warns before it tilts.
function checkLowThresholdWarnsFirst() {
  const tilt = { perNudge: 1, decayPerSec: 0.45, warnAt: 2, tiltAt: 1.5 };
  const { game } = newGame({ tilt });
  launch(game);
  clearOut(game);

  handleEvent(game, ev('nudge', { dir: 'up' }));
  const warnedFirst = !!find(game, 'tiltWarn') && !game.tilt.tilted;
  clearOut(game);
  tick(game, 0.5);
  handleEvent(game, ev('nudge', { dir: 'up' }));
  const tiltedSecond = game.tilt.tilted && !!find(game, 'tilt');
  return { pass: warnedFirst && tiltedSecond, detail: `warnedFirst=${warnedFirst} tiltedSecond=${tiltedSecond}` };
}

const CHECKS = [
  ['diveCompletesAndPromotes', checkDiveCompletesAndPromotes],
  ['rankRaisesScores', checkRankRaisesScores],
  ['laneChangeSelectsDive', checkLaneChangeSelectsDive],
  ['diveTimerFails', checkDiveTimerFails],
  ['tiltDisablesFlippers', checkTiltDisablesFlippers],
  ['lowThresholdWarnsFirst', checkLowThresholdWarnsFirst],
  ['ballSaveReturnsBall', checkBallSaveReturnsBall],
  ['threeBallsEndGame', checkThreeBallsEndGame],
  ['harbourMasterReachable', checkHarbourMasterReachable],
  ['dropBankResets', checkDropBankResets],
];

export function runRulesChecks() {
  const results = {};
  for (let i = 0; i < CHECKS.length; i++) {
    const name = CHECKS[i][0];
    try {
      results[name] = CHECKS[i][1]();
    } catch (err) {
      results[name] = {
        pass: false,
        detail: 'threw: ' + (err && err.message ? err.message : String(err)),
      };
    }
  }
  return results;
}
