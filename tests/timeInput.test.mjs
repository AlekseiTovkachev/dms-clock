import test from "node:test";
import assert from "node:assert/strict";
import {
  createAlarmInputState,
  createSegmentState,
  focusSegment,
  getAlarmInputView,
  getSegmentDisplayText,
  handleAlarmKey,
  handleSegmentKey,
  setAlarmInputPm,
  stepAlarmField,
} from "../engine/timeInput.mjs";

function runTimerKeys(keys, initial = [0, 5, 0]) {
  const segs = [
    createSegmentState({ value: initial[0], minimum: 0, maximum: 99, zeroPad: true }),
    createSegmentState({ value: initial[1], minimum: 0, maximum: 59, zeroPad: true }),
    createSegmentState({ value: initial[2], minimum: 0, maximum: 59, zeroPad: true }),
  ];
  let focus = 0;
  segs[0] = focusSegment(segs[0], false);
  let accepted = false;
  for (const key of keys) {
    const res = handleSegmentKey(segs[focus], key, focus < 2, focus > 0);
    segs[focus] = res.state;
    if (res.accepted) accepted = true;
    if (res.move === "next" && focus < 2) {
      focus += 1;
      segs[focus] = focusSegment(segs[focus], key.length === 1 && key >= "0" && key <= "9");
    } else if (res.move === "previous" && focus > 0) {
      focus -= 1;
      segs[focus] = focusSegment(segs[focus], false);
    }
  }
  const invalid = segs.some((s) => s.invalid);
  const durationMs = (segs[0].value * 3600 + segs[1].value * 60 + segs[2].value) * 1000;
  return { segs, focus, invalid, accepted, durationMs, display: segs.map(getSegmentDisplayText).join(":") };
}

function runAlarmKeys(keys, { hour24 = 15, minute = 0, use24Hour = true } = {}) {
  let state = createAlarmInputState(hour24, minute, use24Hour);
  let accepted = false;
  for (const key of keys) {
    const res = handleAlarmKey(state, key);
    state = res.state;
    if (res.accepted) accepted = true;
  }
  return { state, view: getAlarmInputView(state), accepted };
}

test("Timer HH:MM:SS handles colons, Right Arrow, continuous 6-digit entry, Backspace, and invalid values", () => {
  // Exact regressions from #32
  assert.equal(runTimerKeys([..."00:01:30"]).durationMs, 90_000);
  assert.equal(runTimerKeys(["0", "0", "Right", "0", "1", "Right", "3", "0"]).durationMs, 90_000);
  assert.equal(runTimerKeys([..."00:10:00"]).durationMs, 600_000);
  assert.equal(runTimerKeys([..."00:45:00"]).durationMs, 2_700_000);
  assert.equal(runTimerKeys([..."00:00:15"]).durationMs, 15_000);
  assert.equal(runTimerKeys([..."000130"]).durationMs, 90_000);
  assert.equal(runTimerKeys([..."0:1:30"]).durationMs, 90_000);

  // Explicit double Right Arrow after auto-advance still navigates forward
  const doubleRight = runTimerKeys(["0", "0", "Right", "Right", "1", "5"]);
  assert.equal(doubleRight.durationMs, 315_000); // Hours=00, Minutes untouched 05, Seconds=15

  // Invalid minutes/seconds are flagged and never silently clamped
  const badSec = runTimerKeys([..."00:01:68", "Enter"]);
  assert.equal(badSec.invalid, true);
  assert.equal(badSec.accepted, false);
  assert.equal(badSec.display, "00:01:68");

  // Backspace corrects invalid seconds cleanly
  const fixedSec = runTimerKeys([..."00:01:68", "Backspace", "Backspace", "3", "0", "Enter"]);
  assert.equal(fixedSec.invalid, false);
  assert.equal(fixedSec.accepted, true);
  assert.equal(fixedSec.durationMs, 90_000);

  // Backspace on empty Seconds hops back to Minutes
  const backToMin = runTimerKeys([..."00:01:00", "Backspace", "Backspace", "2", "5"]);
  assert.equal(backToMin.durationMs, 1_500_000);
});

test("Alarm 24h supports HMM, HHMM, colons, Backspace corrections, and rejects invalid times", () => {
  const cases = [
    ["130", 1, 30],
    ["230", 2, 30],
    ["145", 1, 45],
    ["245", 2, 45],
    ["730", 7, 30],
    ["0730", 7, 30],
    ["07:30", 7, 30],
    ["7:30", 7, 30],
    ["1435", 14, 35],
    ["14:35", 14, 35],
    ["0000", 0, 0],
    ["2359", 23, 59],
  ];
  for (const [seq, h, m] of cases) {
    const r = runAlarmKeys([...seq, "Enter"], { hour24: 15, minute: 0, use24Hour: true });
    assert.equal(r.accepted, true, `Expected ${seq} to be accepted`);
    assert.equal(r.view.valid, true, `Expected ${seq} to be valid`);
    assert.equal(r.view.hour24, h, `${seq} hour`);
    assert.equal(r.view.minute, m, `${seq} minute`);
  }

  // Overtyping Minute after 4-digit entry replaces Minute cleanly
  const overtype = runAlarmKeys([..."1435", "0", "7", "Enter"]);
  assert.equal(overtype.accepted, true);
  assert.equal(overtype.view.hour24, 14);
  assert.equal(overtype.view.minute, 7);

  // Backspace corrections in stream & segment modes
  const fix245 = runAlarmKeys([..."245", "Backspace", "0", "Enter"]);
  assert.equal(fix245.accepted, true);
  assert.equal(fix245.view.hour24, 2);
  assert.equal(fix245.view.minute, 40);

  // Invalid minutes & hours are rejected without silent clamping
  for (const bad of ["07:68", "0768", "25:00", "2500", "24:00", "24"]) {
    const r = runAlarmKeys([...bad, "Enter"], { hour24: 15, minute: 0, use24Hour: true });
    assert.equal(r.accepted, false, `Expected ${bad} to be rejected`);
    assert.equal(r.view.valid, false, `Expected ${bad} to be invalid`);
    assert.ok(r.view.errorMessage.length > 0, `Expected error message for ${bad}`);
  }

  // Recovering from invalid 07:68 via Backspace
  const recover = runAlarmKeys([..."07:68", "Backspace", "Backspace", "3", "0", "Enter"]);
  assert.equal(recover.accepted, true);
  assert.equal(recover.view.hour24, 7);
  assert.equal(recover.view.minute, 30);
});

test("Alarm 12h supports HMM and HHMM while preserving AM/PM and rejecting invalid hours", () => {
  // AM preserved
  for (const [seq, h24, m] of [["130", 1, 30], ["145", 1, 45], ["730", 7, 30], ["0730", 7, 30], ["1230", 0, 30]]) {
    const r = runAlarmKeys([...seq, "Enter"], { hour24: 8, minute: 0, use24Hour: false });
    assert.equal(r.accepted, true, `AM ${seq} accepted`);
    assert.equal(r.view.hour24, h24, `AM ${seq} hour24`);
    assert.equal(r.view.minute, m, `AM ${seq} minute`);
    assert.equal(r.view.isPm, false, `AM ${seq} stays AM`);
  }

  // PM preserved
  for (const [seq, h24, m] of [["130", 13, 30], ["145", 13, 45], ["730", 19, 30], ["1230", 12, 30]]) {
    const r = runAlarmKeys([...seq, "Enter"], { hour24: 15, minute: 0, use24Hour: false });
    assert.equal(r.accepted, true, `PM ${seq} accepted`);
    assert.equal(r.view.hour24, h24, `PM ${seq} hour24`);
    assert.equal(r.view.minute, m, `PM ${seq} minute`);
    assert.equal(r.view.isPm, true, `PM ${seq} stays PM`);
  }

  // Toggling PM mid-stream keeps typed digits
  let mid = runAlarmKeys([..."130"], { hour24: 8, minute: 0, use24Hour: false }).state;
  mid = setAlarmInputPm(mid, true);
  const saved = handleAlarmKey(mid, "Enter");
  assert.equal(saved.accepted, true);
  assert.equal(getAlarmInputView(saved.state).hour24, 13);
  assert.equal(getAlarmInputView(saved.state).minute, 30);

  // Invalid 12h times rejected
  for (const bad of ["00:30", "0030", "13:00", "1300", "07:68"]) {
    const r = runAlarmKeys([...bad, "Enter"], { hour24: 8, minute: 0, use24Hour: false });
    assert.equal(r.accepted, false, `12h ${bad} rejected`);
    assert.equal(r.view.valid, false, `12h ${bad} invalid`);
  }

  // Stepping clears invalid state
  const stepped = stepAlarmField(runAlarmKeys([..."07:68"]).state, "minute", 1);
  assert.equal(getAlarmInputView(stepped).valid, true);
});
