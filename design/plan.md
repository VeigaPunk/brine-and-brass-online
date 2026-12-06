# Brine and Brass — plan

## Routing
- **Track:** Full (physics-critical realtime game; modular build).
- **3C:** `realtime-2d` — fixed top-down table, keyboard flippers/plunger/nudge, no camera motion beyond shake.
- **Core loop:** `skill-flow` (primary) + `progression-rng` lite (rank ladder).
- **Runtime:** `modular ESM + runSelfTests` (decision below). No `logic.js`.
- **Lookup triggers:** none needed; pinball physics is written from first principles.

## Genre authenticity
1. *First-glance identity:* a portrait pinball table filling the left of a 960x540 stage, painted with baked light and soft shadows, steel ball, two flippers at the bottom, bumpers and ramps above, and a dark brass score panel with an amber dot-matrix-style message line down the right side. Reads as "desktop pinball, circa 2000" in two seconds.
2. *Native fun:* aiming a live ball with flipper timing — trapping, cradling, and snapping it up a ramp — while the table answers every hit with a thump, bell or light.
3. *Native outcome:* score-chasing over three balls. The milestone is the rank ladder; reaching **Harbour Master** is the "win" (results screen shows the rank reached and the best score). The game always ends when the last ball drains.

## Pitch and signature twist
You run the salvage deck of the *Brine and Brass*: shoot lit lanes to start salvage dives, finish dives to climb from Deckhand to Harbour Master, and every rank multiplies every score on the table.
- **Signature twist [target]:** the *lane change* chooses the dive. Each flipper press rotates which top lane is lit; rolling through the lit lane starts the dive that lane names (Wreck, Winch, Cargo). The player picks their next mission by aiming, not by menu.
- **Peak moment [target]:** rank-up. A ship's horn sounds, the table lamps run a chase, the panel flashes the new rank and multiplier, and every later hit visibly scores more. Reaching Harbour Master repeats it with a bigger show and bonus.

## Experience target
The player feels in control of a heavy steel ball because flippers pass their swing into it and every surface answers with weight-appropriate sound and light.

## Core loop (30 s)
Launch with a charged plunger → keep the ball alive with flippers and nudges → shoot the lit lane / ramps / targets → dive goal ticks on the panel → dive complete → rank up → bigger scores.

## Rules [locked from brief unless tagged]
- Plunger (hold Space to charge, release to fire), two main flippers (Z / left Shift / Left arrow, and / / right Shift / Right arrow) and one upper flipper (follows the right key), three pop bumpers, two slingshots, a bank of three drop targets ("wreck targets"), a spinner ("winch"), two ramps, one sinkhole ("Diving Bell") that holds then fires the ball.
- Three balls [locked]. Ball save for the first 8 s after a ball's first launch, once per ball: a saved ball's relaunch does not re-arm it (2026-12-06 liveness fix; before it, an idle player was saved forever) [assumption].
- Dives [target]: `Wreck Survey` (knock down wreck targets 3 times), `Winch Line` (spin the winch 25 times), `Cargo Haul` (make 3 ramp shots), `Pressure Test` (15 pop bumper hits), `Bell Recovery` (2 Diving Bell locks). Each dive has a 40 s timer; finishing it promotes one rank.
- Nudge [locked]: `X` nudges left, `.` (period) nudges right, `Up arrow` nudges up. Each nudge fills a tilt meter that drains over time; past the warning level the panel shows DANGER; past the threshold the table TILTs: flippers die and the ball is lost with no end-of-ball bonus.
- Ranks [locked]: Deckhand → Rigger → Diver → Bosun → Captain → Harbour Master. Rank multiplier 1, 2, 3, 4, 6, 10 applies to every score.

## Runtime decision (recorded per assignment)
Rules live in local modules (`src/rules.js`), physics in `src/physics.js`, both pure, DOM-free and deterministic, verified by Node harnesses (`test/`) and by `window.__omGame.runSelfTests()` in playtest. Reasons:
- The outcome (when a ball drains) is decided by realtime physics. A `logic.js` holding only the rules would have no honest idle loss (with no inputs no drain event arrives), so `simulate` would prove nothing real.
- Moving physics into `logic.js` would put the physics, table and rules in one file under a 50 ms runtime cap, which blocks fast tuning.
- The Skill allows a hybrid/modular route for realtime games. Missions, rank and tilt stay testable without a human: `src/rules-check.js` scripts event sequences through the rule engine (Node and in-browser), and `src/physics-check.js` runs scripted launches through the real physics.
- Consequence: the CONTRACT's simulate routes do not apply (no `logic.js` outcome). The scaffold `logic.js` is deleted locally; the stale workspace copy is listed in the handoff because sync never deletes.

## Hard invariants (runSelfTests + Node harness)
1. **Containment:** across scripted launches the ball never leaves the table polygon and its position/velocity stay finite.
2. **No tunnelling:** the ball centre never crosses a wall centreline or a flipper's surface within one sub-step.
3. **Bounded energy:** ball speed never exceeds `physics.maxSpeed`; between active kicks (flipper swing, bumper, sling, plunger, nudge, ramp/sink eject) mechanical energy never rises.
4. **Every drain detected:** each ball that leaves through the drain produces exactly one `drain` event and the rules lose exactly one ball (or save it).
5. **Rules ladder:** finishing a dive promotes exactly one rank and raises the multiplier; tilt disables flippers; three lost balls end the game.

## Config levers (all in `src/config.js`, live-editable with F2 and `?tune=`)
Table slope (`physics.gravity`), flipper strength and swing time (`physics.flipper.*`), bumper and slingshot kick, restitution, plunger range (`physics.plunger.minSpeed/maxSpeed`), nudge impulse, tilt threshold, ball-save seconds.

## Feel
Three channels on every hit: sound (synth thump/bell/ratchet), light (lamp flash over the baked table), motion (ball response + small screen shake on bumpers, bigger on rank-up and tilt).

## Scope
- Must have: everything in the brief, title / How to Play / results screens, mute, best score in `localStorage` (`arcade.brine-and-brass.best`), tuning panel.
- Not this time: multiball, high-score name entry table beyond a local top 5, generated audio (brief says all synthesized — the brief wins over the Skill's paid-audio default).

## Brief changes
- Brief asks for "all synthesized" sound; the Skill defaults to generated signature SFX/BGM. The brief wins: no ElevenLabs calls.
- Stage is the CONTRACT's 960x540 (the brief's era list offers 640x480 as an example only); the table occupies a 420x540 portrait area.

## Difficulty plan
Ball save softens the first seconds of every ball; dives are short goals with a generous timer; later ranks only raise multipliers, never shrink windows. Difficulty is tuned by table slope and flipper strength.

## Follow-up opportunities
- Tune shot feel over 2–4 user play rounds using the F2 panel.
- Pre-rendered 3D table / prop sprites via `tripo-web` rows in `assets.csv`.
- Multiball on Harbour Master.
