import test from "node:test";
import assert from "node:assert/strict";
import { createAudioPlayback } from "../engine/audioPlayback.mjs";

const FREE = "/usr/share/sounds/freedesktop/stereo/";

function createFakeRunner() {
  const spawns = [];
  let timer = null;
  return {
    spawns,
    runner: {
      spawn(command, exit) {
        const proc = { command, stopped: false, exit };
        spawns.push(proc);
        return { stop: () => { proc.stopped = true; } };
      },
      schedule(delayMs, fn) {
        timer = { delayMs, fn, cancelled: false };
        const entry = timer;
        return () => { entry.cancelled = true; };
      },
    },
    fireTimer() { if (timer && !timer.cancelled) { const fn = timer.fn; timer = null; fn(); } },
    getTimer: () => timer,
  };
}

test("audio playback escalates pw-play -> paplay -> default sound -> terminal failure and emits chime finish", () => {
  const fake = createFakeRunner(), events = [];
  const player = createAudioPlayback(fake.runner, {
    onChimeFinished: (id) => events.push(["chimeDone", id]),
    onFallbackToDefault: (req, def) => events.push(["fallback", req, def]),
    onPlaybackFailed: (snd) => events.push(["failed", snd]),
  });

  player.sync({ playing: true, mode: "chime", sound: "/custom/bell.wav", alertId: "a1" });
  assert.deepEqual(fake.spawns[0].command, ["pw-play", "/custom/bell.wav"]);
  fake.spawns[0].exit(1); assert.deepEqual(fake.spawns[1].command, ["paplay", "/custom/bell.wav"]);
  fake.spawns[1].exit(1); assert.deepEqual(fake.spawns[2].command, ["pw-play", FREE + "alarm-clock-elapsed.oga"]);
  assert.equal(events[0][0], "fallback");
  fake.spawns[2].exit(1); assert.deepEqual(fake.spawns[3].command, ["paplay", FREE + "alarm-clock-elapsed.oga"]);
  fake.spawns[3].exit(1);
  assert.equal(player.isPlaying(), false);
  assert.deepEqual(events.slice(1), [["failed", "/custom/bell.wav"], ["chimeDone", "a1"]]);
});

test("loop mode restarts after 250ms delay, ignores stale exits after stop or track switch, and handles chime success", () => {
  const fake = createFakeRunner(), chimes = [];
  const player = createAudioPlayback(fake.runner, { onChimeFinished: (id) => chimes.push(id) });

  player.sync({ playing: true, mode: "loop", sound: "/a.oga", alertId: "loop-1" });
  fake.spawns[0].exit(0);
  assert.equal(fake.getTimer().delayMs, 250);
  fake.fireTimer();
  assert.deepEqual([fake.spawns.length, fake.spawns[1].command], [2, ["pw-play", "/a.oga"]]);

  player.sync({ playing: true, mode: "chime", sound: "/b.oga", alertId: "chime-1" });
  assert.equal(fake.spawns[1].stopped, true);
  fake.spawns[1].exit(1);
  assert.deepEqual([fake.spawns.length, fake.spawns[2].command], [3, ["pw-play", "/b.oga"]]);

  fake.spawns[2].exit(0);
  assert.deepEqual([player.isPlaying(), chimes], [false, ["chime-1"]]);

  player.sync({ playing: true, mode: "loop", sound: "/a.oga", alertId: "loop-2" });
  fake.spawns[3].exit(0);
  const pending = fake.getTimer();
  player.stop();
  assert.deepEqual([pending.cancelled, player.isPlaying()], [true, false]);
});

test("playPreview resolves presets/custom paths and handles spawn failure cleanly", () => {
  const fake = createFakeRunner(), states = [];
  const player = createAudioPlayback(fake.runner, { onStateChange: (s) => states.push(s) });

  const resolved = player.playPreview("bell");
  assert.deepEqual([resolved, player.currentSound(), fake.spawns[0].command], [FREE + "bell.oga", FREE + "bell.oga", ["pw-play", FREE + "bell.oga"]]);
  fake.spawns[0].exit(0);
  assert.equal(player.isPlaying(), false);
  assert.deepEqual(states, [{ playing: true, sound: resolved }, { playing: false, sound: "" }]);

  const failed = [];
  const broken = createAudioPlayback({ spawn: () => null }, { onPlaybackFailed: (s) => failed.push(s), onChimeFinished: (id) => failed.push(id) });
  broken.sync({ playing: true, mode: "chime", sound: "/x.oga", alertId: "a-null" });
  assert.deepEqual([broken.isPlaying(), failed], [false, ["/x.oga", "a-null"]]);
});
