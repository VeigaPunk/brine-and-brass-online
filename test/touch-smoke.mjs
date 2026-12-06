#!/usr/bin/env node
// Brine and Brass — headless touch smoke (dev only; never loaded by the game).
// Plays a fresh profile with fingers only, on an emulated phone: title and How to Play in touch
// wording, a finger on each flipper and on the plunger itself, a thumb on each side of the screen,
// two-finger holds, the Pause and Nudge bar, the ♪ button, Back, and a whole session to the result.
//
// Needs a static server on the game root and Playwright (resolved from `npm root -g`)
// driving /usr/bin/chromium. Usage:
//   node test/touch-smoke.mjs --url http://127.0.0.1:8080/ --out DIR [--size 915x412]
// Sizes worth running: 915x412 (a wide phone), 640x360 (16:9: the stage fills the screen) and
// 390x844 (held upright). Exit 0 when every check passes, with no console errors or failed requests.

import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const arg = (name, fb) => { const i = process.argv.indexOf(name); return i < 0 ? fb : process.argv[i + 1]; };
const url = arg('--url', 'http://127.0.0.1:8080/');
const out = arg('--out', 'touch-out');
const [vw, vh] = arg('--size', '915x412').split('x').map(Number);
const tag = `touch-${vw}x${vh}`;
mkdirSync(out, { recursive: true });

const require = createRequire(join(execSync('npm root -g').toString().trim(), 'noop.js'));
const { chromium } = require('playwright');

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [], failed = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));
page.on('requestfailed', r => failed.push(r.url()));
page.on('response', r => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });

// Raw touch points through the DevTools protocol, so several fingers can be down at once.
const cdp = await ctx.newCDPSession(page);
const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x: Math.round(x), y: Math.round(y), id })) });
const state = () => page.evaluate(() => window.__omGame.getState());
const stats = () => page.evaluate(() => window.__omGame.getStats());
const wait = ms => page.waitForTimeout(ms);
const shot = async name => { const p = join(out, `${tag}-${name}.png`); await page.screenshot({ path: p }); console.log('shot', p); };
const checks = [];
const check = (name, pass, detail = '') => { checks.push({ name, pass: !!pass }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const rect = sel => page.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; }, sel);

await page.goto(url);
await page.waitForFunction(() => window.__omGame && window.__omGame.getState().phase !== 'loading', null, { timeout: 15000 });
await wait(500);

// the stage on screen, and table points (table space is 420 x 540, 70 stage px in from the left)
const stage = await rect('#game');
const k = stage.width / 960;
const at = (tx, ty) => [stage.left + (70 + tx) * k, stage.top + ty * k];
const upright = vh > vw;
// where thumbs rest: level with the stage on a wide screen, in the bar below it on an upright one
const thumbY = upright ? stage.bottom + (vh - stage.bottom) / 2 : vh * 0.7;
const LEFT = [vw * 0.12, thumbY], RIGHT = [vw * 0.86, thumbY];

const title = await page.evaluate(() => ({
  touch: document.body.classList.contains('touch'),
  foot: document.querySelector('#title .foot').innerText,
  appLink: !document.getElementById('app-link').hidden,
  rotate: getComputedStyle(document.getElementById('rotate')).display !== 'none',
}));
check('a touch device starts in touch mode', title.touch);
check('the title names the touch control', /Tap Play/.test(title.foot) && !/Space/.test(title.foot), title.foot);
const inWorkspace = url.includes('/api/games/');
check(inWorkspace ? 'Android app link hidden in the OpenGame workspace' : 'Android app link shown on the site title', inWorkspace ? !title.appLink : title.appLink);
check(upright ? 'held upright: the turn-the-screen line shows' : 'held sideways: no turn-the-screen line', title.rotate === upright);
if (upright) {
  const [r, m] = [await rect('#rotate'), await rect('#mute')];
  const text = await page.evaluate(() => { const range = document.createRange(); range.selectNodeContents(document.getElementById('rotate')); const b = range.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; });
  check('the line sits in the bar above the stage', text.top >= 0 && text.bottom <= stage.top && r.bottom <= stage.top + 1, `text ${Math.round(text.top)}..${Math.round(text.bottom)}, stage top ${Math.round(stage.top)}`);
  check('the line clears the ♪ button', text.top >= m.bottom || text.left >= m.right || text.right <= m.left, `text top ${Math.round(text.top)}, ♪ bottom ${Math.round(m.bottom)}`);
}
await shot('01-title');
await page.tap('#howto-btn');
await wait(300);
const howto = await page.evaluate(() => [...document.querySelectorAll('#howto tbody')].map(t => getComputedStyle(t).display));
check('How to Play shows only the touch rows', howto[0] !== 'none' && howto[1] === 'none', JSON.stringify(howto));
const card = await rect('#howto .plate');
check('the How to Play card fits the stage', card.left >= stage.left && card.right <= stage.right && card.top >= stage.top && card.bottom <= stage.bottom, `card ${Math.round(card.left)},${Math.round(card.top)}..${Math.round(card.right)},${Math.round(card.bottom)}`);
await shot('02-howto');
await page.tap('#howto-back');
await wait(300);
await page.tap('#start');
await wait(2300);
let s = await state();
check('Play by tap', s.mode === 'play' && s.gamePhase === 'ready', `${s.mode}/${s.gamePhase}`);
check('the message line names the touch control', s.message === 'HOLD RIGHT TO LAUNCH', s.message);
await shot('03-ready');

// the bar and the ♪ button: every button is the top element at its own middle
const covered = await page.evaluate(() => [...document.querySelectorAll('#touchbar button, #mute')].filter(b => {
  const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return e !== b;
}).map(b => b.id || b.dataset.nudge));
check('Pause, the three nudges and ♪ do not cover one another', covered.length === 0, covered.join(','));
const muteBox = await rect('#mute'), barBox = await rect('#touchbar');
check('♪ stays clear of the bar', muteBox.right <= barBox.left || muteBox.left >= barBox.right || muteBox.bottom <= barBox.top || muteBox.top >= barBox.bottom, `♪ ${Math.round(muteBox.left)}..${Math.round(muteBox.right)}, bar ${Math.round(barBox.left)}..${Math.round(barBox.right)}`);

// a finger on the parts themselves, while the ball waits on the plunger
const flipR = at(245, 490), flipL = at(150, 490), knob = at(394, 520);
await touch('touchStart', [[...flipR, 1]]);
await wait(140);
s = await state();
check('a finger on the right flipper raises the right flipper', s.flippers.R.up && !s.flippers.L.up && !s.plunger.held, JSON.stringify({ L: s.flippers.L.up, R: s.flippers.R.up, plunger: s.plunger.held }));
await touch('touchEnd', []);
await wait(120);
await touch('touchStart', [[...flipL, 2]]);
await wait(140);
s = await state();
check('a finger on the left flipper raises the left flipper', s.flippers.L.up && !s.flippers.R.up, JSON.stringify({ L: s.flippers.L.up, R: s.flippers.R.up }));
await touch('touchEnd', []);
await wait(120);
await touch('touchStart', [[...knob, 3]]);
await wait(500);
s = await state();
check('a finger on the plunger pulls the plunger', s.plunger.held && s.plunger.charge > 0.2 && !s.flippers.L.up, JSON.stringify(s.plunger));
await shot('04-finger-on-plunger');
await touch('touchEnd', []);
await wait(150);
s = await state();
check('lifting it launches', s.ballBody.mode !== 'plunger', s.ballBody.mode);

// a thumb on the right side, from the next serve on
const launchByThumb = async ms => { await touch('touchStart', [[...RIGHT, 9]]); await wait(ms); const held = (await state()).plunger.held; await touch('touchEnd', []); return held; };
let thumbPulled = false;
for (let i = 0; i < 60 && !thumbPulled; i++) {
  s = await state();
  if (s.mode !== 'play') break;
  if (s.gamePhase === 'ready' && s.ballBody.mode === 'plunger') thumbPulled = await launchByThumb(600);
  await wait(200);
}
check('a thumb held on the right side pulls the plunger', thumbPulled);
await wait(400);

// both flippers at once, then lift one
await touch('touchStart', [[...LEFT, 1]]);
await touch('touchStart', [[...LEFT, 1], [...RIGHT, 2]]);
await wait(150);
s = await state();
check('a thumb on each side holds both flippers', s.flippers.L.up && s.flippers.R.up, JSON.stringify({ L: s.flippers.L.up, R: s.flippers.R.up }));
await shot('05-both-flippers');
await touch('touchEnd', []);
await wait(150);
s = await state();
check('lifting releases them', !s.flippers.L.up && !s.flippers.R.up);
await touch('touchStart', [[...LEFT, 3]]);
await touch('touchStart', [[...LEFT, 3], [...RIGHT, 4]]);
await wait(100);
await touch('touchEnd', [[...LEFT, 3]]);
await wait(100);
s = await state();
check('one thumb up, the other flipper stays', s.flippers.R.up && !s.flippers.L.up, JSON.stringify({ L: s.flippers.L.up, R: s.flippers.R.up }));
await touch('touchEnd', []);
const st = await stats();
check('the coach is past launch and both flippers', st.coach.step >= 2, JSON.stringify(st.coach));

// nudge from the bar while the ball is live, pause, resume, Back
for (let i = 0; i < 30; i++) { s = await state(); if (s.gamePhase === 'live' && s.ballBody.mode === 'live') break; if (s.gamePhase === 'ready') await launchByThumb(500); await wait(200); }
const before = (await state()).tilt.meter;
await page.tap('#touchbar [data-nudge="right"]');
await wait(100);
s = await state();
const muted = await page.evaluate(() => document.getElementById('mute').classList.contains('off'));
check('Nudge ▶ nudges (hull stress rises) and does not mute', s.tilt.meter > before && !muted, `${before} -> ${s.tilt.meter}, muted ${muted}`);
await page.tap('#mute');
const mutedNow = await page.evaluate(() => document.getElementById('mute').classList.contains('off'));
await page.tap('#mute');
check('♪ mutes', mutedNow === true);
await page.tap('#t-pause');
await wait(150);
s = await state();
check('Pause pauses', s.paused === true);
await shot('06-paused');
await page.tap('#paused');
await wait(150);
s = await state();
check('a tap resumes', s.paused === false);
const back = await page.evaluate(() => [window.__omGame.sendAction({ type: 'back' }), window.__omGame.getState().paused, window.__omGame.sendAction({ type: 'back' })]);
check('Back pauses, then a second Back answers "leave"', back[0] === true && back[1] === true && back[2] === false, JSON.stringify(back));
await page.tap('#paused');

// play out by thumb: launch on every serve, flip both sides now and then, until the result screen
const t0 = Date.now();
let n = 0;
while (Date.now() - t0 < 150000) {
  s = await state();
  if (s.mode === 'result') break;
  if (s.gamePhase === 'ready' && s.ballBody.mode === 'plunger') await launchByThumb(400);
  else if (Date.now() - t0 < 15000 && n++ % 9 === 0) { await touch('touchStart', [[...LEFT, 21], [...RIGHT, 22]]); await wait(90); await touch('touchEnd', []); }
  await wait(200);
}
check('a session by touch reaches the result screen', s.mode === 'result', `${((Date.now() - t0) / 1000).toFixed(1)} s, score ${s.score}`);
await wait(400);
await shot('07-result');
await page.tap('#again');
await wait(400);
s = await state();
check('Play Again by tap', s.mode === 'play', s.mode);
await wait(1800);
await shot('08-second-game');
const self = await page.evaluate(() => window.__omGame.runSelfTests());
const bad = Object.entries(self).filter(([, v]) => !v.pass);
check('runSelfTests all pass', bad.length === 0, `${Object.keys(self).length} checks${bad.length ? ' failed: ' + bad.map(([name]) => name).join(',') : ''}`);
check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
check('no failed requests', failed.length === 0, failed.slice(0, 5).join(' | '));
await browser.close();
const ok = checks.every(c => c.pass);
console.log(`TOUCH ${ok ? 'PASS' : 'FAIL'} ${vw}x${vh} ${checks.filter(c => c.pass).length}/${checks.length}`);
process.exit(ok ? 0 : 1);
