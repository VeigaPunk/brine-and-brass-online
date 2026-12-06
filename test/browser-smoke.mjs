#!/usr/bin/env node
// Brine and Brass — headless browser smoke (dev only; never loaded by the game).
// Plays a scripted first session on a fresh profile: title -> How to Play -> play
// (launch, flips, coach strip) -> result screen, with screenshots along the way.
//
// Needs a static server on the game root and Playwright (resolved from `npm root -g`)
// driving /usr/bin/chromium. Usage:
//   node test/browser-smoke.mjs --url http://127.0.0.1:4302/ --out DIR [--size 960x540] [--reduced]
// Exit 0 when the page loads, there are no console errors or failed requests (other than
// /motion-api/ assets), every runSelfTests check passes and the result screen is reached.

import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const arg = (name, fb) => { const i = process.argv.indexOf(name); return i < 0 ? fb : process.argv[i + 1]; };
const url = arg('--url', 'http://127.0.0.1:4302/');
const out = arg('--out', 'smoke-out');
const [vw, vh] = arg('--size', '960x540').split('x').map(Number);
const reduced = process.argv.includes('--reduced');
const tag = `${vw}x${vh}${reduced ? '-reduced' : ''}`;
mkdirSync(out, { recursive: true });

const require = createRequire(join(execSync('npm root -g').toString().trim(), 'noop.js'));
const { chromium } = require('playwright');

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
const page = await ctx.newPage();
// test doubles installed before the game loads: a scriptable standard gamepad (off until a
// test turns it on) and a counter on stereo panners so table-position audio is observable.
await page.addInitScript(() => {
  window.__pad = { on: false, buttons: new Array(17).fill(0) };
  navigator.getGamepads = () => (window.__pad.on ? [{ connected: true, mapping: 'standard', buttons: window.__pad.buttons.map(v => ({ pressed: !!v, value: v })), axes: [0, 0, 0, 0] }] : []);
  window.__panners = 0;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC) { const orig = AC.prototype.createStereoPanner; AC.prototype.createStereoPanner = function () { window.__panners++; return orig.call(this); }; }
});
const errors = [], failed = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));
page.on('requestfailed', r => { if (!r.url().includes('/motion-api/')) failed.push(r.url()); });
page.on('response', r => { if (r.status() >= 400 && !r.url().includes('/motion-api/')) failed.push(`${r.status()} ${r.url()}`); });

const shot = async name => { const p = join(out, `${tag}-${name}.png`); await page.screenshot({ path: p }); console.log('shot', p); };
const state = () => page.evaluate(() => window.__omGame.getState());
const act = a => page.evaluate(x => window.__omGame.sendAction(x), a);
const wait = ms => page.waitForTimeout(ms);
const checks = [];
const check = (name, pass, detail = '') => { checks.push({ name, pass: !!pass }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${detail}`); };

await page.goto(url);
await page.waitForFunction(() => window.__omGame && window.__omGame.getState().phase !== 'loading', null, { timeout: 15000 });
await wait(400);
await shot('01-title');
check('title shown', await page.isVisible('#title'));
const motion = await page.evaluate(() => [window.__omGame.getStats().motionReduced, document.getElementById('motion').textContent]);
check('motion setting follows the OS preference', motion[0] === reduced && motion[1] === `Reduced motion: ${reduced ? 'On' : 'Off'}`, JSON.stringify(motion));
await page.click('#motion');
const toggled = await page.evaluate(() => [window.__omGame.getStats().motionReduced, localStorage.getItem('arcade.brine-and-brass.motion')]);
await page.click('#motion');
const back = await page.evaluate(() => window.__omGame.getStats().motionReduced);
check('reduced-motion toggle flips and persists', toggled[0] === !reduced && toggled[1] === JSON.stringify(reduced ? 'full' : 'reduced') && back === reduced, JSON.stringify(toggled));
const fresh = await page.evaluate(() => document.getElementById('howto-btn').classList.contains('fresh'));
check('fresh profile flags How to Play', fresh);

await page.keyboard.press('KeyH');
await wait(250);
await shot('02-howto');
check('how to play opens with H', await page.isVisible('#howto'));
await page.keyboard.press('Escape');
await wait(150);
check('back to title', await page.isVisible('#title'));

// keyboard focus: Tab moves a visible focus ring between title buttons
await page.keyboard.press('Tab');
await wait(100);
const focusId = await page.evaluate(() => document.activeElement?.id);
await shot('03-title-focus');
check('tab focus lands on a title button', ['start', 'howto-btn', 'motion'].includes(focusId), focusId);

// play on the real keyboard path: Space starts, hold Space to charge
await page.focus('#start');
await page.keyboard.press('Space');
await wait(500);
await shot('04-coach-launch');
let s = await state();
check('play started', s.mode === 'play' && s.gamePhase === 'ready', `${s.mode}/${s.gamePhase}`);
const coach1 = await page.evaluate(() => window.__omGame.getStats().coach);
check('coach strip at step 0 (launch)', coach1 && coach1.step === 0, JSON.stringify(coach1));
await page.keyboard.down('Space');
await wait(900);
await page.keyboard.up('Space');
await wait(700);
await shot('05-coach-flippers');
const coach2 = await page.evaluate(() => window.__omGame.getStats().coach);
check('coach advanced after launch', coach2 && coach2.step >= 1, JSON.stringify(coach2));
await page.keyboard.press('KeyZ');
await wait(120);
await page.keyboard.press('Slash');
await wait(250);
// frame sequence of a flipper swing (visual pose: smear, overshoot, settle)
await page.keyboard.down('KeyZ');
for (let i = 0; i < 4; i++) { await shot(`06-flip-${i}`); }
await page.keyboard.up('KeyZ');
await wait(300);
const coach3 = await page.evaluate(() => window.__omGame.getStats().coach);
check('coach advanced after both flippers', coach3 && coach3.step >= 2, JSON.stringify(coach3));
await shot('07-coach-lane');

// a dive through the real rules for the teach-by-doing target rings (ball must be in play)
for (let i = 0; i < 40; i++) {
  s = await state();
  if (s.gamePhase === 'live') break;
  if (s.gamePhase === 'ready' && i % 8 === 0) await act({ type: 'launch', charge: 0.6 });
  await wait(250);
}
await act({ type: 'tableEvent', event: { type: 'rollover', id: ['laneA', 'laneB', 'laneC'][s.lanes.cursor] } });
await wait(700);
await shot('08-dive-targets');
s = await state();
const coach4 = await page.evaluate(() => window.__omGame.getStats().coach);
check('dive started from lit lane', !!s.dive, s.dive?.id);
check('coach step 3 rings the dive targets', coach4.step === 3 && coach4.marks > 0, JSON.stringify(coach4));
const panners = await page.evaluate(() => window.__panners);
check('table events are panned', panners > 0, `stereo panners created ${panners}`);
const shakeAfterBumper = await page.evaluate(() => { window.__omGame.sendAction({ type: 'tableEvent', event: { type: 'bumper', id: 'bump1', x: 150, y: 140 } }); return window.__omGame.getStats().shake; });
check(reduced ? 'reduced motion: a bumper hit does not shake' : 'a bumper hit shakes the table', reduced ? shakeAfterBumper === 0 : shakeAfterBumper > 0, `shake ${shakeAfterBumper}`);

const self = await page.evaluate(() => window.__omGame.runSelfTests());
const bad = Object.entries(self).filter(([, v]) => !v.pass);
check('runSelfTests all pass', bad.length === 0, `${Object.keys(self).length} checks${bad.length ? ' failed: ' + bad.map(([k]) => k).join(',') : ''}`);

// finish the session by idle drain: launch on every serve, never flip, until the result screen
const t0 = Date.now();
let shotLive = false, lastLaunch = 0;
while (Date.now() - t0 < 150000) {
  s = await state();
  if (s.mode === 'result') break;
  if (s.gamePhase === 'ready' && Date.now() - lastLaunch > 1500) { lastLaunch = Date.now(); await act({ type: 'launch', charge: 0.6 }); }
  if (!shotLive && s.gamePhase === 'live' && s.ballBody.mode === 'live' && Math.hypot(s.ballBody.vx, s.ballBody.vy) > 900) { shotLive = true; await shot('09-ball-fast'); }
  await wait(120);
}
check('idle session ends', s.mode === 'result', `${((Date.now() - t0) / 1000).toFixed(1)} s`);
const coachEnd = await page.evaluate(() => window.__omGame.getStats().coach);
check('coach completes after the first dive ends', coachEnd.step === coachEnd.total, JSON.stringify(coachEnd));
s = await state();
await wait(500);
await shot('10-result');
check('result screen reached', s.mode === 'result', `${s.mode} score ${s.score} rank ${s.rankName}`);
const badges = await page.evaluate(() => document.querySelectorAll('#result-badges .badge').length);
check('result shows collection badges', badges === 11, `badges ${badges}`);

await page.keyboard.press('Escape');
await wait(400);
await shot('11-title-after');
const got = await page.evaluate(() => document.querySelectorAll('#title-badges .badge.got').length);
check('title salvage log shows earned badges', got >= 1, `got ${got}`);

// gamepad: A on the title starts a game; LB raises the left flipper; Start pauses
await page.evaluate(() => { window.__pad.on = true; });
await wait(200);
await page.evaluate(() => { window.__pad.buttons[0] = 1; });
await wait(150);
await page.evaluate(() => { window.__pad.buttons[0] = 0; });
await wait(200);
s = await state();
check('gamepad A starts from the title', s.mode === 'play', s.mode);
await page.evaluate(() => { window.__pad.buttons[4] = 1; });
await wait(200);
s = await state();
check('gamepad LB raises the left flipper', s.flippers.L.up === true, JSON.stringify(s.flippers.L));
await shot('12-gamepad-hints');
await page.evaluate(() => { window.__pad.buttons[4] = 0; window.__pad.buttons[9] = 1; });
await wait(150);
await page.evaluate(() => { window.__pad.buttons[9] = 0; });
s = await state();
check('gamepad Start pauses', s.paused === true);
await page.evaluate(() => { window.__pad.on = false; });

check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
check('no failed requests', failed.length === 0, failed.slice(0, 5).join(' | '));
await browser.close();
const ok = checks.every(c => c.pass);
console.log(`SMOKE ${ok ? 'PASS' : 'FAIL'} ${tag} ${checks.filter(c => c.pass).length}/${checks.length}`);
process.exit(ok ? 0 : 1);
