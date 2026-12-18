import test from "node:test";
import assert from "node:assert/strict";
import { createAudioPlayback } from "../engine/audioPlayback.mjs";

function createFakeRunner() {
  const spawns = [];
  let timer = null;
  return {
    spawns,
    runner: {
      spawn(command, onExit) {
        const proc = { command, stopped: false, exit: (code) => onExit(code) };
        spawns.push(proc);
        return { stop: () => { proc.stopped = true; } };
      },
      schedule(delayMs, fn) {
        const entry = { delayMs, fn, cancelled: false };
        timer = entry;
        return () => { entry.cancelled = true; };
      },
    },
    fireTimer() {
      if (timer && !timer.cancelled) {
        const fn = timer.fn;
        timer = null;
        fn();
      }
    },
    getTimer: () => timer,
  };
}

test("audio playback escalates pw-play -> paplay -> default sound -> terminal failure and emits chime finish", () => {
  const fake = createFakeRunner();
  const events = [];
  const player = createAudioPlayback(fake.runner, {
    onChimeFinished: (id) => events.push(["chimeDone", id]),
    onFallbackToDefault: (req, def) => events.push(["fallback", req, def]),
    onPlaybackFailed: (snd) => events.push(["failed", snd]),
  });

  player.sync({ playing: true, mode: "chime", sound: "/custom/bell.wav", alertId: "a1" });
  assert.deepEqual(fake.spawns[0].command, ["pw-play", "/custom/bell.wav"]);

  // pw-play fails -> falls back to paplay on same sound
  fake.spawns[0].exit(1);
  assert.deepEqual(fake.spawns[1].command, ["paplay", "/custom/bell.wav"]);

  // paplay fails -> falls back to default sound via pw-play + notifies fallback
  fake.spawns[1].exit(1);
  assert.deepEqual(fake.spawns[2].command, ["pw-play", "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga"]);
  assert.equal(events[0][0], "fallback");

  // Default sound fails on pw-play -> tries paplay on default -> terminal failure + chimeDone
  fake.spawns[2].exit(1);
  assert.deepEqual(fake.spawns[3].command, ["paplay", "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga"]);
  fake.spawns[3].exit(1);

  assert.equal(player.isPlaying(), false);
  assert.deepEqual(events.slice(1), [
    ["failed", "/custom/bell.wav"],
    ["chimeDone", "a1"],
  ]);
});

test("loop mode restarts after 250ms delay, ignores stale exits after stop or track switch, and handles chime success", () => {
  const fake = createFakeRunner();
  const chimes = [];
  const player = createAudioPlayback(fake.runner, {
    onChimeFinished: (id) => chimes.push(id),
  });

  // Loop plays, succeeds, schedules 250ms restart, then relaunches
  player.sync({ playing: true, mode: "loop", sound: "/a.oga", alertId: "loop-1" });
  fake.spawns[0].exit(0);
  assert.equal(fake.getTimer().delayMs, 250);
  fake.fireTimer();
  assert.equal(fake.spawns.length, 2);
  assert.deepEqual(fake.spawns[1].command, ["pw-play", "/a.oga"]);

  // Switching track stops old process; stale exit from old process does NOT trigger fallback or loop
  player.sync({ playing: true, mode: "chime", sound: "/b.oga", alertId: "chime-1" });
  assert.equal(fake.spawns[1].stopped, true);
  fake.spawns[1].exit(1);
  assert.equal(fake.spawns.length, 3);
  assert.deepEqual(fake.spawns[2].command, ["pw-play", "/b.oga"]);

  // Chime succeeds -> idle and notifies alertChimeFinished
  fake.spawns[2].exit(0);
  assert.equal(player.isPlaying(), false);
  assert.deepEqual(chimes, ["chime-1"]);

  // Stopping during pending loop timer cancels timer so nothing relaunches
  player.sync({ playing: true, mode: "loop", sound: "/a.oga", alertId: "loop-2" });
  fake.spawns[3].exit(0);
  const pending = fake.getTimer();
  player.stop();
  assert.equal(pending.cancelled, true);
  assert.equal(player.isPlaying(), false);
});

test("playPreview resolves presets/custom paths and handles spawn failure cleanly", () => {
  const fake = createFakeRunner();
  const states = [];
  const player = createAudioPlayback(fake.runner, {
    onStateChange: (s) => states.push(s),
  });

  const resolved = player.playPreview("bell");
  assert.equal(resolved, "/usr/share/sounds/freedesktop/stereo/bell.oga");
  assert.equal(player.currentSound(), resolved);
  assert.deepEqual(fake.spawns[0].command, ["pw-play", resolved]);
  fake.spawns[0].exit(0);
  assert.equal(player.isPlaying(), false);
  assert.deepEqual(states, [
    { playing: true, sound: resolved },
    { playing: false, sound: "" },
  ]);

  // Spawn returning null reports failure and clears chime alert cleanly
  const failed = [];
  const broken = createAudioPlayback(
    { spawn: () => null },
    { onPlaybackFailed: (s) => failed.push(s), onChimeFinished: (id) => failed.push(id) },
  );
  broken.sync({ playing: true, mode: "chime", sound: "/x.oga", alertId: "a-null" });
  assert.equal(broken.isPlaying(), false);
  assert.deepEqual(failed, ["/x.oga", "a-null"]);
});
