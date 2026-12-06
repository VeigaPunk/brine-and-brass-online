# Android app 1.0.0: release audit

Only what actually ran is recorded here (2026-12-06). The device is the emulator AVD `medium_phone`
(Android 16, 1080×2400 shown in landscape as 2400×1080, Google APIs), driven by `adb`. The browser checks ran
in headless Chromium (Playwright) against a static server that serves the game at `/brine-and-brass-online/`.

## Touch controls (the one change to the game in this pass)

The table was built for keyboard and gamepad. For the phone it gained a touch path, input and prompts only:

- Left half of the screen: left flipper. Right half: right flipper and the upper flipper. A finger landing on the
  right half while the ball waits on the plunger pulls the plunger instead; lifting it launches. Each finger keeps
  the role it started with, so both flippers can be held at once.
- A bar over the score panel's nameplate during play on touch screens: Pause and Nudge ◀ ▲ ▶ (nudge acts on the
  press). Mute stays the ♪ button in the corner. A paused game resumes with a tap anywhere.
- On touch screens the title line, How to Play, the first-voyage coach, the panel's control list, the message line
  and the pause card name the touch controls. The app always starts in touch; on the web a touch-first screen
  does, and the last device used wins after that.
- Physics, rules and timing are unchanged: `node test/physics-harness.mjs --launches 5000` and `--extremes`
  give the same verdicts and counts as before the change (only wall time differs), `node test/rules-test.mjs`
  and `node test/shot-sweep.mjs` give byte-identical output.

## Build

- `tools/build-apk.sh` → `brine-and-brass-1.0.0.apk`, signed with the new key in `~/.config/brine-and-brass/`
  (created by the script on the first build), certificate SHA-256
  `0c611fdcbbac323c6a6ab6410f46b3c82209ad4b0a7d3aa7820840d2352bf53f`, pinned in `tools/release-apk.sh` and shown on
  `app/`. Two builds from the same tree gave the same SHA-256.
- `apksigner verify --min-sdk-version 26`: verifies (v2 and v3 schemes, one signer).
- `aapt2 dump badging`: package `io.github.veigapunk.brineandbrass`, `versionCode='1' versionName='1.0.0'`,
  `minSdkVersion:'26'`, `targetSdkVersion:'36'`, compile SDK 36, landscape.
- Permissions: none (`aapt2 dump permissions` lists no `uses-permission`).
- `assets/` equals `git ls-files index.html client.js style.css src` (12 files, compared with `diff`). Design notes,
  tests (including `test/browser-smoke.mjs`), tools, `app/` and `android/` are not in the APK.

## Device

| Item | What ran | Observed |
| --- | --- | --- |
| Install and launch | install-and-launch smoke script | `RESULT: PASS`: installed, launcher activity up, same process alive 12 s after launch and after a tap, app focused, no fatal exception or ANR, 0 WebView console error lines |
| Title in touch mode | screenshot after launch | title reads "Tap Play to start"; panel lists the touch controls; no "Android app" link inside the app |
| Play by touch | `input tap` on Play | game starts, message line "HOLD RIGHT TO LAUNCH", coach "Hold the RIGHT SIDE to pull the plunger", touch bar shown |
| Plunger by touch | `input swipe` held 1.4 s on the right half, screenshot mid-hold, release | plunger drawn pulled while held; after release the ball is up the plunger lane and the coach moves to the flipper step |
| Flippers by touch | held `input swipe` on the left half, then on the right half, then six quick pairs | the left flipper is drawn up in the screenshot taken during the left-half press; the right-half press registered too (the coach's flipper step, which needs both flippers, completed), though its screenshot landed after the flipper fell |
| Back | `KEYCODE_BACK` during play, then again | first Back shows the Paused card; second Back puts the launcher in front with the app process still running |
| Audio in the background | `dumpsys audio` for the app's AAudio stream | `started` during play, `stopped` with the app in the background, `started` again after returning |
| Return | relaunch from the launcher, tap | the game is still paused where it was ("Tap anywhere to continue"); a tap resumes it |
| Saves persist | `am force-stop`, relaunch, Play | the first-voyage coach continues at the step reached before (localStorage kept) |
| Logcat | whole run | 0 `FATAL EXCEPTION`, 0 ANR, 0 WebView console errors (only the WebView's own HTTP-cache start-up lines) |

Two-finger play (both flippers held, then one lifted) is not expressible with `adb input`; it ran in headless
Chromium with Chrome DevTools touch events: both flippers up with two fingers, the other stays up when one lifts.

## Not checked

- A real phone: touch feel and latency, how comfortable the nudge bar is to reach, audio heard through a speaker
  (only the stream state was observed), Android 8 to 15 (the emulator runs 16), Android 12L and older's Back path.
- Nudge by touch on the device: the tap landed while the ball was waiting on the plunger, where nudges do nothing.
  The nudge buttons raised the hull-stress gauge in the headless touch run.
