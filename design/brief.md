# Brine and Brass: user brief

Verbatim passages from the user's idea sketch. This is the source of intent; do not edit it.

**Brine and Brass** (single-table desktop pinball). One original table in the spirit of the pinball that came with a desktop computer around 2000, themed on a deep-sea salvage ship.

- **The table.** A fixed top-down view that looks pre-rendered: one painted table image with baked lighting and soft shadows, lights that switch on over it, and a score panel down the right side with a message line.
- **Play.** A spring plunger you hold to charge, two main flippers and one upper flipper, three pop bumpers, slingshots, drop targets, a spinner, two ramps and a sinkhole that holds the ball before firing it back.
- **Missions and rank.** Lit lanes start a salvage dive with a short goal, such as hitting the wreck targets three times. Finishing dives promotes you from Deckhand up to Harbour Master, and each rank raises the scores.
- **Controls.** Two keyboard keys for the flippers, the space bar for the plunger, and nudge keys that tilt the table if you overdo them.
- **Sound.** Chunky, short and loud: thumps, bells, a ratchet on the spinner, a horn on rank-up, all synthesized.

Honest read on difficulty: the table, rules, missions and sound are easy for this tool. The ball and flipper physics are not, and they are the whole game. The specifics:

- **It is hand-written physics.** The tool blocks outside libraries loaded from the web and only bundles a 3D renderer, so collision and bounce are written from scratch.
- **Fast balls pass through thin walls** unless each frame is split into several small steps. This is the classic pinball bug.
- **Flippers must pass their swing speed into the ball**, or shots feel dead and aiming is impossible.
- **The automated checks cannot judge feel.** They can confirm the ball never escapes the table or slips through a flipper across thousands of launches, but only you can say whether a shot feels right.

Expect a playable table from the first build and then two to four rounds of you playing and reporting what feels off. That makes it a medium project, more than the cave flyer and comparable to the tower defense, with the effort in tuning instead of content.

## What carries the feel of that era (applies to every game)

The mechanics are easy to copy. The feel comes from details worth putting in the brief every time:

- A small fixed stage, such as 640 by 480 or 550 by 400, scaled up crisply instead of a fluid full-window layout.
- A fixed 60 Hz timestep, input handled on the same frame, and a restart that takes well under a second.
- A title screen with Play and Instructions, a short preloader bar, and a medal or rank screen at the end.
- Flat vector shapes with thick outlines, or low-resolution pixel art with nearest-neighbour scaling. Ask for the `pixel` or `minimal` style when creating the game.
- Synthesized bleeps, noise bursts and a short looping tune. This is what the Web Audio fallback does by default, so the zero-key path is the authentic one here.
- An upgrade shop between rounds and a local high-score table saved in the browser.
