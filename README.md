# Brine and Brass

A pinball table on the deck of a deep-sea salvage ship: shoot the lit lanes to start salvage dives and climb from Deckhand to Harbour Master.

**[Play in the browser](https://veigapunk.github.io/brine-and-brass-online/)** · **[Download the Android app (APK)](https://github.com/VeigaPunk/brine-and-brass-online/releases/latest/download/brine-and-brass.apk)** · [Latest release](https://github.com/VeigaPunk/brine-and-brass-online/releases/latest)

[![Brine and Brass in play: the ball above the flippers, score numbers by the wreck targets and a brass banner reading "Promoted: Rigger"](docs/table.png)](https://veigapunk.github.io/brine-and-brass-online/)

Free, with no ads and no account. Play with a keyboard, a gamepad or by touch. Scores stay on your own device, and the Android app works offline.

## How to play

You get three balls. Launch each one with the plunger, keep it alive with the flippers, and aim it at the table's targets.

- **Salvage dives.** Every flipper press moves the blinking top lane. Roll the ball through it to start the dive that lane names: Wreck Survey (knock down the wreck targets), Winch Line (spin the winch), Cargo Haul (make ramp shots), Pressure Test (pop bumper hits) or Bell Recovery (lock the ball in the Diving Bell). Finish the goal before the dive timer runs out.
- **Rank.** Each finished dive promotes you: Deckhand, Rigger, Diver, Bosun, Captain, Harbour Master. Every rank multiplies every score on the table, up to ×10.
- **Nudge** the table to save a ball, but watch the hull-stress gauge on the left: push too hard and the table tilts, the flippers die and the ball is lost.
- A ball lost in its first few seconds comes back, once per ball.

The first game teaches the controls as you play. Your best score, your top five and a salvage log of the ranks and dives you have reached are kept in the browser (or in the app).

### Controls

| | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Left flipper | `Z`, `←` or left Shift | LB, LT or D-pad left | left side of the screen |
| Right and upper flipper | `/`, `→` or right Shift | RB, RT or D-pad right | right side of the screen |
| Plunger (hold, let go to launch) | `Space` | A | hold the right side while the ball waits on the plunger |
| Nudge left, right, up | `X`, `.`, `↑` | X, B, Y | ◀ ▶ ▲ on the bar at the top of the score panel |
| Pause, mute | `P`, `M` | Start | Pause on that bar, ♪ in the corner |

![The touch layout on a phone held sideways: the table on the left, Pause and the three Nudge buttons on a bar above the score panel](docs/touch.png)

On a touch screen, rest a thumb on each side: each finger keeps the job it started with, so both flippers can be held up at once. The two sides meet between the flippers, so a finger on a flipper, or on the plunger, works it too. The table is laid out for a screen held sideways.

Reduced motion (on the title screen) turns off screen shake, flashes and pulsing; it follows your system setting until you change it. `F2` opens a tuning panel for the table's physics and sound levels; changes are saved in your browser.

## Running it yourself

There is no build step and no server code. Serve the folder with any static file server and open it:

```sh
python3 -m http.server 8080
# http://localhost:8080/
```

## Checks

The ball physics and the rules are plain JavaScript modules that run under Node:

```sh
node test/physics-harness.mjs --launches 5000   # 5000 launches: the ball never escapes, tunnels or gains energy
node test/physics-harness.mjs --extremes        # the same at both ends of every tuning lever
node test/rules-test.mjs                        # dives, ranks, tilt, ball save and a long scripted game
node test/shot-sweep.mjs                        # aimed-shot timing report (Markdown)
```

In the browser, `window.__omGame.runSelfTests()` runs the physics and rules checks against the live page. Two scripts play a whole first game in headless Chromium through Playwright, one with the keyboard and a gamepad, one with fingers on an emulated phone:

```sh
node test/browser-smoke.mjs --url http://localhost:8080/ --out smoke-shots [--size 390x844] [--reduced]
node test/touch-smoke.mjs --url http://localhost:8080/ --out touch-shots [--size 640x360]
```

`design/` holds the original brief, the plan, the art direction and the verification record.

## Android app

**[Download brine-and-brass.apk](https://github.com/VeigaPunk/brine-and-brass-online/releases/latest/download/brine-and-brass.apk)**: one tap on the phone downloads the app from the [latest release](https://github.com/VeigaPunk/brine-and-brass-online/releases/latest); open the file to install it. It needs Android 8.0 or later, is under 200 KB and asks for no permissions. The app is not in the Play Store, so Android asks you to allow installs from your browser the first time; the [download page](https://veigapunk.github.io/brine-and-brass-online/app/) walks through it and lists the signing certificate's fingerprint for anyone who wants to check the file.

The app is the same game, full-screen in landscape, played by touch and working offline. Android's Back button pauses a game; pressing it again leaves the app with the game still paused.

Building it yourself is only for people changing the app. `android/` is the small native wrapper. `tools/build-apk.sh` builds the signed release APK; it needs JDK 17 or newer, the Android SDK (platform 36 and build-tools) and a signing key described at the top of that script. Only the game files tracked by git are packed into the APK. `tools/release-apk.sh` publishes the built APK as the latest release of the public repository (`--dry-run` shows what it would do; `android/release-notes/` holds what changed in each version), and `tools/publish.sh` publishes the site.

## Credits and third-party

- The table art, the launcher icon, every sound effect and the music are original and made in code: the table is painted on a canvas at load (`src/render.js`), the sound and the sea-shanty loop are synthesized with Web Audio (`src/audio.js`). The game loads no image, audio or font files; the two pictures on this page (`docs/`) are screenshots of it. `design/assets.csv` lists every asset.
- The Android app includes [AndroidX WebKit](https://developer.android.com/jetpack/androidx/releases/webkit) (Apache License 2.0). `android/gradlew` and `android/gradle/wrapper/` are the [Gradle](https://gradle.org/) wrapper (Apache License 2.0).
