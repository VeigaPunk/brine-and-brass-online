// Brine and Brass — every tuning lever in one place.
// Units: table pixels (the table is 420 x 540, y grows DOWN the table toward the flippers), seconds.
// Modules must read these values at use time (never copy them into module-level constants) so the
// in-game tuning panel (F2) and `?tune=` overrides take effect immediately.

export const CONFIG = {
  physics: {
    gravity: 1150,          // px/s^2 down the table: the "table slope". Higher = faster, harder game.
    substeps: 10,           // physics sub-steps per 60 Hz frame (dt = 1/600 s). Anti-tunnelling.
    maxSpeed: 2600,         // hard cap on ball speed, px/s. Must stay < ballR * 60 * substeps.
    damping: 0.04,          // rolling drag, fraction of velocity lost per second.
    restitution: {
      wall: 0.42,           // wood/steel rails
      rubber: 0.62,         // posts and passive rubbers
      flipper: 0.28,        // rubber on the flipper (relative to the flipper surface)
      target: 0.35,         // drop targets
    },
    wallFriction: 0.06,     // tangential speed lost on wall contact (0..1)
    flipper: {
      swingTime: 0.055,     // s from rest to fully up. Shorter = faster swing = harder shots.
      returnTime: 0.10,     // s from up back to rest
      strength: 1.6,       // multiplier on the flipper surface velocity transferred into the ball
      upperStrength: 1.4,   // same for the upper flipper
    },
    bumperKick: 560,        // outward speed a pop bumper guarantees, px/s
    slingKick: 470,         // speed a slingshot adds along its face normal, px/s
    slingMinSpeed: 60,      // slower contacts do not fire the slingshot
    plunger: {
      chargeTime: 1.1,      // s of holding Space to reach full charge
      minSpeed: 700,        // launch speed at zero charge (a dribble that falls back)
      maxSpeed: 2050,       // launch speed at full charge
    },
    nudge: {
      impulse: 150,         // px/s added to the ball per nudge (opposite the table bump)
      cooldown: 0.25,       // s between accepted nudges
    },
    spinnerPxPerSpin: 90,   // ball speed (px/s) worth one spinner revolution
    sinkHoldSec: 1.3,       // the Diving Bell holds the ball this long before firing it
    sinkEjectSpeed: 900,    // px/s
    rampMinSpeed: 520,      // slower balls roll back out of a ramp entrance
    rampSpeed: 640,         // speed along the ramp rail, px/s
  },
  rules: {
    balls: 3,
    ballSaveSec: 8,         // drains within this many seconds of a launch are returned
    tilt: {
      perNudge: 1,          // tilt meter added per nudge
      decayPerSec: 0.45,    // meter recovered per second
      warnAt: 2,            // meter value that shows DANGER
      tiltAt: 3.2,          // meter value that tilts the table
    },
    diveTimeSec: 40,        // time to finish a salvage dive once started
    ranks: ['Deckhand', 'Rigger', 'Diver', 'Bosun', 'Captain', 'Harbour Master'],
    rankMult: [1, 2, 3, 4, 6, 10],   // every score is multiplied by the current rank's value
    scores: {
      bumper: 100, sling: 50, wall: 0, rollover: 500, laneSet: 5000, drop: 750, dropBank: 10000,
      spinner: 100, ramp: 5000, sink: 3000, diveComplete: 25000, harbourMaster: 250000,
      inlane: 1000, outlane: 2000, dive: 1000,
    },
  },
  feel: {
    shake: 1.0,             // screen shake multiplier (0 disables)
    hitStopMs: 0,           // optional freeze on big hits; 0 keeps the ball always moving
    musicVolume: 0.5,
    sfxVolume: 0.9,
  },
};

// Deep-merges a flat override map such as { 'physics.gravity': 1200, 'physics.flipper.swingTime': 0.07 }.
export function applyOverrides(cfg, overrides) {
  for (const [path, value] of Object.entries(overrides || {})) {
    const keys = path.split('.');
    let node = cfg;
    for (let i = 0; i < keys.length - 1; i++) {
      if (node == null || typeof node[keys[i]] !== 'object') { node = null; break; }
      node = node[keys[i]];
    }
    const last = keys[keys.length - 1];
    if (node && typeof node[last] === 'number' && Number.isFinite(+value)) node[last] = +value;
  }
  return cfg;
}

// Lever list shown by the tuning panel: [path, label, min, max, step].
export const LEVERS = [
  ['physics.gravity', 'Table slope (gravity)', 600, 2000, 10],
  ['physics.flipper.strength', 'Flipper strength', 0.5, 2.4, 0.02],
  ['physics.flipper.swingTime', 'Flipper swing time (s)', 0.03, 0.15, 0.005],
  ['physics.flipper.returnTime', 'Flipper return time (s)', 0.04, 0.2, 0.005],
  ['physics.bumperKick', 'Bumper kick', 200, 1000, 10],
  ['physics.slingKick', 'Slingshot kick', 150, 900, 10],
  ['physics.restitution.wall', 'Wall bounce', 0.1, 0.9, 0.01],
  ['physics.restitution.rubber', 'Rubber bounce', 0.2, 0.95, 0.01],
  ['physics.restitution.flipper', 'Flipper bounce', 0.0, 0.8, 0.01],
  ['physics.plunger.minSpeed', 'Plunger min speed', 300, 1500, 10],
  ['physics.plunger.maxSpeed', 'Plunger max speed', 1000, 2500, 10],
  ['physics.nudge.impulse', 'Nudge impulse', 0, 400, 5],
  ['rules.tilt.tiltAt', 'Tilt threshold', 1.5, 8, 0.1],
  ['rules.ballSaveSec', 'Ball save (s)', 0, 20, 1],
  ['feel.shake', 'Screen shake', 0, 2, 0.05],
  ['feel.musicVolume', 'Music volume', 0, 1, 0.05],
  ['feel.sfxVolume', 'Sound effects volume', 0, 1, 0.05],
];
