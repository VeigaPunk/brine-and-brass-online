# Brine and Brass — style

**Medium:** a painted, pre-rendered-looking table under one warm overhead lamp, seen straight down. Everything on the playfield is baked once into an offscreen canvas (soft drop shadows to the lower-right, top-left key light, vignette toward the drain); only lamps, the ball, flippers, drop targets, spinner blade and the Diving Bell light are drawn live over it. A dim live water layer sits between the bake and the lamps: a slow caustic net masked brightest toward the top-left lamp, three soft light shafts falling down-right, and drifting silt motes. It stays below the ball and lamps in brightness.

**Rejected cliché:** neon space/cyber pinball (black field, cyan glow lines). This table is wet wood, riveted brass and deep teal water.

**Palette**
- Playfield: deep sea teal `#0f3b44` → abyss `#08212a` gradient toward the bottom, with faint painted sonar rings and a sunken wreck silhouette under the bumpers.
- Wood rails and apron: varnished mahogany `#5a2e1a` / `#7a4326` with a highlight line `#b7774a`.
- Brass: `#b8862b` base, `#f1cf7a` highlight, `#6b4a12` shadow — bumper caps, flipper pivots, rivets, lane guides.
- Rubber: off-white `#e9e3d2` rings with grey shadow.
- Lamps off: dark tinted glass (`rgba(0,0,0,.35)` over the lamp colour). Lamps on: amber `#ffb534`, sea green `#3fe0b0`, signal red `#ff4a3d`, with additive glow.
- Ball: polished steel, radial highlight, fixed specular dot top-left, soft contact shadow.
- Panel (right side, 960x540 stage x≥540): dark brass-framed slab `#16110b` with an amber dot-matrix message line `#ffb534` on `#1a0f05`, engraved labels in `#c9a35a`.

**Type:** a heavy condensed sans for labels (system `Impact, "Arial Narrow Bold", sans-serif`), and a 5x7 dot-matrix rendering for the message line and score (drawn as dots on canvas, not a web font).

**Role contrast:** playfield (dark, low saturation) < rails and brass (mid) < ball, flippers, lit lamps (brightest). The ball must be the brightest object below the bumpers at all times.

**Motion:** lamps snap on/off (no long fades; at most 80 ms glow decay), screen shake only on bumpers (tiny), tilt and rank-up (strong). Rank-up runs a lamp chase across the table. Flippers are drawn with a few degrees of overshoot and settle at the stop plus a faint swing smear (the physics sweep itself stays linear); a fast ball leaves a short steel streak; bumper caps kick out on a hit with a 1–2 frame white impact ring. Reduced motion (OS setting or the title's "Reduced motion" toggle) removes shake, the impact ring and pulsing, and freezes the water light.
