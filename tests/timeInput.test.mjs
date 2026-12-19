import test from "node:test";
import assert from "node:assert/strict";
import {
  createAlarmInputState, createSegmentState, focusSegment, getAlarmInputView,
  getSegmentDisplayText, handleAlarmKey, handleSegmentKey, setAlarmInputPm, stepAlarmField,
} from "../engine/timeInput.mjs";

function runTimerKeys(keys, initial = [0, 5, 0]) {
  const segs = [99, 59, 59].map((maximum, i) => createSegmentState({ value: initial[i], minimum: 0, maximum, zeroPad: true }));
  let focus = 0, accepted = false;
  segs[0] = focusSegment(segs[0], false);
  for (const key of keys) {
    const res = handleSegmentKey(segs[focus], key, focus < 2, focus > 0);
    segs[focus] = res.state;
    if (res.accepted) accepted = true;
    if (res.move === "next" && focus < 2) segs[++focus] = focusSegment(segs[focus], key.length === 1 && key >= "0" && key <= "9");
    else if (res.move === "previous" && focus > 0) segs[--focus] = focusSegment(segs[focus], false);
  }
  return {
    segs, focus, accepted,
    invalid: segs.some((s) => s.invalid),
    durationMs: (segs[0].value * 3600 + segs[1].value * 60 + segs[2].value) * 1000,
    display: segs.map(getSegmentDisplayText).join(":"),
  };
}

function runAlarmKeys(keys, { hour24 = 15, minute = 0, use24Hour = true } = {}) {
  let state = createAlarmInputState(hour24, minute, use24Hour), accepted = false;
  for (const key of keys) {
    const res = handleAlarmKey(state, key);
    state = res.state;
    if (res.accepted) accepted = true;
  }
  return { state, view: getAlarmInputView(state), accepted };
}

test("Timer HH:MM:SS handles colons, Right Arrow, continuous 6-digit entry, Backspace, and invalid values", () => {
  for (const [keys, exp] of [
    [[..."00:01:30"], 90_000], [["0", "0", "Right", "0", "1", "Right", "3", "0"], 90_000],
    [[..."00:10:00"], 600_000], [[..."00:45:00"], 2_700_000], [[..."00:00:15"], 15_000],
    [[..."000130"], 90_000], [[..."0:1:30"], 90_000], [["0", "0", "Right", "Right", "1", "5"], 315_000],
    [[..."00:01:00", "Backspace", "Backspace", "2", "5"], 1_500_000],
  ]) assert.equal(runTimerKeys(keys).durationMs, exp);

  const badSec = runTimerKeys([..."00:01:68", "Enter"]);
  assert.deepEqual([badSec.invalid, badSec.accepted, badSec.display], [true, false, "00:01:68"]);

  const fixedSec = runTimerKeys([..."00:01:68", "Backspace", "Backspace", "3", "0", "Enter"]);
  assert.deepEqual([fixedSec.invalid, fixedSec.accepted, fixedSec.durationMs], [false, true, 90_000]);
});

test("Alarm 24h supports HMM, HHMM, colons, Backspace corrections, and rejects invalid times", () => {
  const cases = [
    ["130", 1, 30], ["230", 2, 30], ["145", 1, 45], ["245", 2, 45], ["730", 7, 30], ["0730", 7, 30],
    ["07:30", 7, 30], ["7:30", 7, 30], ["1435", 14, 35], ["14:35", 14, 35], ["0000", 0, 0], ["2359", 23, 59],
  ];
  for (const [seq, h, m] of cases) {
    const r = runAlarmKeys([...seq, "Enter"]);
    assert.deepEqual([r.accepted, r.view.valid, r.view.hour24, r.view.minute], [true, true, h, m], seq);
  }
  for (const [keys, h, m] of [
    [[..."1435", "0", "7", "Enter"], 14, 7],
    [[..."245", "Backspace", "0", "Enter"], 2, 40],
    [[..."07:68", "Backspace", "Backspace", "3", "0", "Enter"], 7, 30],
  ]) {
    const r = runAlarmKeys(keys);
    assert.deepEqual([r.accepted, r.view.hour24, r.view.minute], [true, h, m]);
  }
  for (const bad of ["07:68", "0768", "25:00", "2500", "24:00", "24"]) {
    const r = runAlarmKeys([...bad, "Enter"]);
    assert.deepEqual([r.accepted, r.view.valid, r.view.errorMessage.length > 0], [false, false, true], bad);
  }
});

test("Alarm 12h supports HMM and HHMM while preserving AM/PM and rejecting invalid hours", () => {
  for (const [hour24, isPm, list] of [
    [8, false, [["130", 1, 30], ["145", 1, 45], ["730", 7, 30], ["0730", 7, 30], ["1230", 0, 30]]],
    [15, true, [["130", 13, 30], ["145", 13, 45], ["730", 19, 30], ["1230", 12, 30]]],
  ]) {
    for (const [seq, h24, m] of list) {
      const r = runAlarmKeys([...seq, "Enter"], { hour24, minute: 0, use24Hour: false });
      assert.deepEqual([r.accepted, r.view.hour24, r.view.minute, r.view.isPm], [true, h24, m, isPm], `${isPm ? "PM" : "AM"} ${seq}`);
    }
  }
  const mid = setAlarmInputPm(runAlarmKeys([..."130"], { hour24: 8, minute: 0, use24Hour: false }).state, true);
  const saved = handleAlarmKey(mid, "Enter");
  assert.deepEqual([saved.accepted, getAlarmInputView(saved.state).hour24, getAlarmInputView(saved.state).minute], [true, 13, 30]);

  for (const bad of ["00:30", "0030", "13:00", "1300", "07:68"]) {
    const r = runAlarmKeys([...bad, "Enter"], { hour24: 8, minute: 0, use24Hour: false });
    assert.deepEqual([r.accepted, r.view.valid], [false, false], `12h ${bad}`);
  }
  assert.equal(getAlarmInputView(stepAlarmField(runAlarmKeys([..."07:68"]).state, "minute", 1)).valid, true);
});
