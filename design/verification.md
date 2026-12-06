# Brine and Brass — verification

Only checks that actually ran are recorded here (2026-12-01, branch `game/brine-and-brass`). Shot feel, flipper timing feel, sound quality and fun are **not** verified by any of them; they need the user's play rounds.

## Runtime route
Modular ESM, no `logic.js` (reasons in `plan.md`). `openmotion_game_simulate` does not apply. Physics and rules are verified by Node harnesses and by `window.__omGame.runSelfTests()` inside the playtest. `validate` reports `hasLogicModule: false`.

## Node checks (Node v24.21.0, run from `brine-and-brass/`)
| Command | Result |
|---|---|
| `node test/physics-harness.mjs --launches 5000` | exit 0. `VERDICT: PASS launches=5000 drains=4950 stuck=8 tunnels=0 flipperTunnels=0 energy=0 speed=0`, escapes 0, nonFinite 0, undetected/duplicate drains 0, maxSpeed 2600 (the cap), 23.97 s |
| same, reachability | top lanes region 95.9 %, bump1 46.7 %, bump2 69.1 %, bump3 79.5 %, rampL 14.2 %, rampR 12.3 %, Diving Bell 53.5 % of launches (random/bot flipper input) |
| `node test/physics-harness.mjs --extremes` | exit 0. Max-lever corner (gravity 2000, wall 0.9, rubber 0.95, bumper 1000, sling 900, plunger 2500, nudge 400): 800 launches, all violation counts 0, stuck 1. Min-lever corner: 800 launches, all violation counts 0, stuck 44 (slow balls at gravity 600; not a violation) |
| probe: strength 2.2, swing 0.03 s, gravity 600 | 800 launches, `batchOk` true, all violation counts 0 |
| `node test/rules-test.mjs` | exit 0, `RESULT 10/10 checks passed` (dive promotes, rank raises scores, lane change selects dive, dive timer fails, tilt disables flippers, ball save, three balls end game, Harbour Master reachable, drop bank resets, 5000-event long game) |
| `node test/shot-sweep.mjs` | runs; flipper exit speed at 50 px from pivot 1765 px/s (L/R), U 1296 px/s; cradle-release flip peak 1856 px/s. Sweep after the retune: first-hit windows from main flippers rampL 4 f, rampR 3 f + 2 f, Diving Bell 7 f, drop1 4 f, winch 2 f, laneC 2 f |

The harness checks every sub-step: containment in the legal ball-centre polygon, centre crossing any wall/drop/flipper centreline (also in the flipper's own frame, so a flipper sweeping across the ball counts), speed cap, finite values, and mechanical energy never rising without an active source. Every plunger hold length 1..66 frames is covered. An adversarial review found three blind spots in the first version (gate energy pop, unsampled weak launches, flipper-sweep tunnel blind spot); all three were fixed and re-verified.

## Gates (workspace game `d9fc4859-3ecd-49f6-a52a-97ec155c2af9`)
- `node tools/sync-game.mjs brine-and-brass` → 21 files, 311,622 bytes; `write_files` applied.
- `openmotion_game_validate` → `passed: true`, no diagnostics; only warning was the missing cover (since captured).
- `openmotion_game_playtest` (1 client, explicit script: hold Space 1 s and release, Z, Right arrow, both flippers held, X nudge, scripted rank-up via `tableEvent` actions through the real rules, relaunch): 21/21 assertions passed, 0 console errors, 0 failed requests; scriptedMovement 35.7 units; every `runSelfTests` check passed (physics containment/no-tunnel/energy/drain over 60 in-browser launches in ~0.3 s, 9 rules checks, live world finite, stage letterboxed, screen flow). Contact sheet: `assets/playtests/test-a1142450-…-sheet-61810ccd.png`.
- `openmotion_game_capture_cover` → `assets/cover.png` (1280x720, ball in play mid-table). Metadata title/description/controls updated.

## Local checks (headless Chromium via Playwright)
- Title, How to Play, play, tilt (hull-stress gauge full, TILT on the message line, flippers dead), three drained balls → result screen with rank, score, new-best note and top-5 list; `arcade.brine-and-brass.best` written to localStorage. No console errors.

## Concept-polish pass (2026-12-06, Node v24.23.0)
Baseline runs before any edit, then the same commands after the last edit.

| Command | Baseline | After |
|---|---|---|
| `node test/physics-harness.mjs --launches 5000` | `VERDICT: PASS launches=5000 drains=4950 stuck=8 tunnels=0 flipperTunnels=0 energy=0 speed=0` | identical JSON and verdict (only wall time differs) |
| `node test/physics-harness.mjs --extremes` | max corner 800/762 drains stuck 1, min corner 800/496 stuck 44, all violations 0, PASS | identical apart from `ms` |
| `node test/shot-sweep.mjs` | 202-line report | byte-identical |
| `node test/rules-test.mjs` | `RESULT 10/10` | `RESULT 11/11`: new `idleGameEnds` (idle player, ball drains 2.5 s after every launch: game over at 21.1 s, 3 balls lost, one save per ball); `ballSaveReturnsBall` now asserts `notRearmed` instead of `rearmed`; `longGame` line identical |
| `node test/browser-smoke.mjs --url http://127.0.0.1:4302/ --out DIR` (new, dev only; headless `/usr/bin/chromium` via global Playwright) | — | `SMOKE PASS 960x540 26/26`, `SMOKE PASS 390x844 26/26` (`--size 390x844`), `SMOKE PASS 960x540-reduced 26/26` (`--reduced`) |

The smoke plays a fresh profile: title, How to Play, keyboard Tab focus, Space start, held-Space launch, both flippers, a dive started through the real rules, `runSelfTests()` (17/17 pass), then idle drains to the result screen (about 20 s), the title salvage log, and a scripted standard gamepad (A starts, LB raises the left flipper, Start pauses). It asserts 0 console errors and 0 failed requests, the coach steps, the reduced-motion default and toggle, shake 0 under reduced motion, and that table events create stereo panners.

Also run: physics easing of the real flipper sweep (`1-(1-p)^3`) in a scratch checkout changed the shot sweep (Diving Bell first-hit window 7 f to 4 f, lane C direct window lost), so the easing ships as a rendered pose only. Frame-exact capture with Playwright's fake clock shows the drawn overshoot and smear on the arrival frames. Old saves (`best`, `top`, `bestRank`, `tune`, `muted` from before this pass) load: best line, 3 rank badges, tuned gravity, coach skipped. Frame times at 1920x1080 headless, 240 frames: mean 16.62 ms, p95 16.8 ms after; 16.60 / 16.8 before.

Not verified by any check: how the coach, water light, flipper pose, ball streak or table panning feel or sound to a person; gamepad on real hardware (only a scripted `navigator.getGamepads` double); screen-reader reading of the badge strip.

## Known gaps (P2)
1. Shot feel and flipper timing are untuned by a human; tune with F2 (values persist in the browser) and report numbers.
2. `stuck` is 8 of 5000 random launches (ball nearly at rest > 3 s somewhere other than plunger/bell); not an invariant failure, but a slow-roll spot may exist. The player can nudge it free; no automatic ball search exists.
3. Top lanes A and B are only reached via caroms in the shot sweep; lane C has a direct window.
4. Audio is synthesized and unheard by any check (headless); loudness and character are unverified.
5. The `shot-sweep.md` prose inference about inlane friction predates the friction fix; the sweep numbers above are current.
6. Fixed 2026-12-06: ball save re-armed on every relaunch, so an idle player was saved forever (a headless probe saw ball 1 saved 13 times in 40 s). Now once per ball.

## Touch controls and Android release 1.0.0 (2026-12-06)
Touch input and touch prompts were added (screen halves for flippers and plunger, a Pause and Nudge bar over the nameplate); physics, rules and timing did not change. Same commands, baseline before the first edit and after the last:

| Command | After |
|---|---|
| `node test/physics-harness.mjs --launches 5000` | `VERDICT: PASS launches=5000 drains=4950 stuck=8 tunnels=0 flipperTunnels=0 energy=0 speed=0`, identical to the baseline apart from `ms` |
| `node test/physics-harness.mjs --extremes` | PASS, identical apart from `ms` |
| `node test/rules-test.mjs` | `RESULT 11/11`, byte-identical |
| `node test/shot-sweep.mjs` | byte-identical |
| `node test/browser-smoke.mjs` at 960x540 and 390x844, game served at `/brine-and-brass-online/` | `SMOKE PASS 26/26` both |

A touch-only headless run (Chrome DevTools touch events, 915x412, phone emulation) passed 22/22: touch prompts on the title, How to Play, message line and coach; Play by tap; the right half held pulls the plunger and its release launches; two fingers hold both flippers and lifting one keeps the other up; the nudge button raises the hull-stress gauge; Pause and tap-to-continue; Back pauses and then answers "leave"; a whole session by touch to the result screen; `runSelfTests()` 17/17; 0 console errors and 0 failed requests. The same run against the OpenGame workspace copy also passed, with the Android app link hidden there. The Android app is recorded in `android-release-report.md`.

## Finishing pass and 1.0.1 (2026-12-06)
A pass over the public repository, site, download page, release and app as a stranger meets them. Found on the 1.0.0 build and changed:

- On a 16:9 touch screen (640x360) the ♪ button covered Nudge ▶: the point in the middle of that button belonged to ♪. On touch screens ♪ now sits in the top left corner.
- The two touch sides met in the middle of the screen, which is the table's right wall, so the whole table was "left": a finger on the plunger knob the coach rings, or on the right flipper, raised the left flipper (seen in headless Chromium and on the emulator). The sides now meet on the playfield's centre line for a finger level with the stage, and a finger on the plunger or right of it pulls the plunger while the ball waits. In the bars above and below an upright stage the sides still meet mid-screen.
- A touch screen held upright showed the stage as a strip with no word about turning it; the bar above the stage now says so.
- Touch wording differed between How to Play, the coach, the panel hints, the README, the download page and the release notes; they now say the same thing. Scores from one hit overprinted each other; they stack.

Physics, rules and timing did not change. Same commands, baseline before the first edit and after the last:

| Command | After |
|---|---|
| `node test/physics-harness.mjs --launches 5000` | `VERDICT: PASS launches=5000 drains=4950 stuck=8 tunnels=0 flipperTunnels=0 energy=0 speed=0`; `diff` against the baseline shows only the two `ms` lines |
| `node test/physics-harness.mjs --extremes` | PASS; `diff` shows only `ms` |
| `node test/rules-test.mjs` | `RESULT 11/11`, byte-identical (`cmp`) |
| `node test/shot-sweep.mjs` | byte-identical (`cmp`) |
| `node test/browser-smoke.mjs` at 960x540, 390x844 and `--reduced`, game served at `/brine-and-brass-online/` | `SMOKE PASS 26/26` each |
| `node test/touch-smoke.mjs` (new) at 915x412, 640x360 and 390x844 | `TOUCH PASS 29/29`, `29/29`, `31/31` |
| `node test/touch-smoke.mjs` at 915x412 with the game served at `/api/games/<id>/play/` under the OpenGame workspace's own `Content-Security-Policy` (sandbox) | `TOUCH PASS 29/29`, Android app link hidden, 0 console errors, 0 failed requests |

The touch smoke plays a fresh profile with fingers only (Chrome DevTools touch events on an emulated phone): touch wording on the title, How to Play (and that its card fits the stage), a finger on each flipper and on the plunger while the ball waits, a thumb on each side, two-finger holds, Nudge ▶ (the hull-stress gauge rises and the sound stays on), ♪, Pause, tap to continue, Back, a whole session to the result screen, Play Again and `runSelfTests()` (17/17). At 390x844 it also checks that the turn-the-screen line sits in the bar above the stage and clears ♪. Run against the 1.0.0 site, the same finger-on-the-plunger probe left the plunger unheld with the left flipper up, and the middle of Nudge ▶ at 640x360 hit ♪.

Not verified by any check: touch on a real phone (reach, latency, how the top-left ♪ sits under a thumb), a real 16:9 device (the emulator's screen is 20:9; the 16:9 case ran in headless Chromium only).
