// Pure keyboard state machines for DigitStepper (Timer HH:MM:SS) and Alarm (HMM/HHMM + 12h/24h).

const pad2 = (n: number): string => String(Math.max(0, Math.floor(n))).padStart(2, "0");

const isSingleDigit = (s: string): boolean => s.length === 1 && s >= "0" && s <= "9";

export interface SegmentState {
  value: number;
  minimum: number;
  maximum: number;
  zeroPad: boolean;
  buffer: string;
  justAutoAdvanced: boolean;
  freshEntry: boolean;
  invalid: boolean;
}

export interface SegmentActionResult {
  state: SegmentState;
  committedValue: number | null;
  move: "none" | "next" | "previous";
  accepted: boolean;
}

export function createSegmentState(opts: {
  value: number;
  minimum?: number;
  maximum?: number;
  zeroPad?: boolean;
}): SegmentState {
  const minimum = opts.minimum ?? 0;
  const maximum = opts.maximum ?? 59;
  const clamped = Math.max(minimum, Math.min(maximum, Math.floor(opts.value)));
  return {
    value: clamped,
    minimum,
    maximum,
    zeroPad: opts.zeroPad !== false,
    buffer: "",
    justAutoAdvanced: false,
    freshEntry: true,
    invalid: false,
  };
}

export function formatSegmentValue(value: number, minimum: number, maximum: number, zeroPad: boolean): string {
  const clamped = Math.max(minimum, Math.min(maximum, Math.floor(value)));
  return zeroPad && clamped < 10 ? "0" + clamped : String(clamped);
}

export function getSegmentDisplayText(state: SegmentState): string {
  if (state.buffer.length === 2) return state.buffer;
  if (state.buffer.length === 1) return state.zeroPad ? "0" + state.buffer : state.buffer;
  return formatSegmentValue(state.value, state.minimum, state.maximum, state.zeroPad);
}

export function focusSegment(state: SegmentState, autoAdvanced = false): SegmentState {
  return {
    ...state,
    buffer: state.invalid ? state.buffer : "",
    justAutoAdvanced: autoAdvanced,
    freshEntry: !state.invalid,
  };
}

export function blurSegment(state: SegmentState): SegmentActionResult {
  if (state.buffer.length === 0) {
    return {
      state: { ...state, justAutoAdvanced: false, freshEntry: true },
      committedValue: null,
      move: "none",
      accepted: false,
    };
  }
  const parsed = parseInt(state.buffer, 10);
  if (isFinite(parsed) && parsed >= state.minimum && parsed <= state.maximum) {
    return {
      state: {
        ...state,
        value: parsed,
        buffer: "",
        justAutoAdvanced: false,
        freshEntry: true,
        invalid: false,
      },
      committedValue: parsed,
      move: "none",
      accepted: false,
    };
  }
  return {
    state: { ...state, justAutoAdvanced: false, invalid: true },
    committedValue: null,
    move: "none",
    accepted: false,
  };
}

export function stepSegment(state: SegmentState, delta: number): SegmentActionResult {
  const span = state.maximum - state.minimum + 1;
  const next = state.minimum + (((state.value - state.minimum + delta) % span) + span) % span;
  return {
    state: {
      ...state,
      value: next,
      buffer: "",
      justAutoAdvanced: false,
      freshEntry: true,
      invalid: false,
    },
    committedValue: next,
    move: "none",
    accepted: false,
  };
}

export function handleSegmentKey(
  state: SegmentState,
  key: string,
  hasNext: boolean,
  hasPrevious: boolean,
): SegmentActionResult {
  if (isSingleDigit(key)) {
    const startFresh = state.freshEntry || state.buffer.length === 0 || state.buffer.length >= 2;
    if (startFresh) {
      const d = parseInt(key, 10);
      const valid = d >= state.minimum && d <= state.maximum;
      return {
        state: {
          ...state,
          value: valid ? d : state.value,
          buffer: key,
          justAutoAdvanced: false,
          freshEntry: false,
          invalid: false,
        },
        committedValue: valid ? d : null,
        move: "none",
        accepted: false,
      };
    }

    const combinedStr = state.buffer + key;
    const combined = parseInt(combinedStr, 10);
    if (combined >= state.minimum && combined <= state.maximum) {
      return {
        state: {
          ...state,
          value: combined,
          buffer: "",
          justAutoAdvanced: false,
          freshEntry: true,
          invalid: false,
        },
        committedValue: combined,
        move: hasNext ? "next" : "none",
        accepted: false,
      };
    }

    // Invalid 2-digit entry (e.g. 68 in minutes/seconds): flag error, never clamp silently.
    return {
      state: {
        ...state,
        buffer: combinedStr,
        justAutoAdvanced: false,
        freshEntry: false,
        invalid: true,
      },
      committedValue: null,
      move: "none",
      accepted: false,
    };
  }

  if (key === ":" || key === "Right") {
    if (state.justAutoAdvanced) {
      return {
        state: { ...state, justAutoAdvanced: false },
        committedValue: null,
        move: "none",
        accepted: false,
      };
    }
    if (!hasNext) {
      return { state, committedValue: null, move: "none", accepted: false };
    }
    const flushed = blurSegment(state);
    if (flushed.state.invalid) return flushed;
    return { ...flushed, move: "next" };
  }

  if (key === "Left") {
    if (!hasPrevious) {
      return { state, committedValue: null, move: "none", accepted: false };
    }
    const flushed = blurSegment(state);
    if (flushed.state.invalid) return flushed;
    return { ...flushed, move: "previous" };
  }

  if (key === "Backspace" || key === "Delete") {
    if (state.buffer.length === 2) {
      const prefix = state.buffer.slice(0, 1);
      const d = parseInt(prefix, 10);
      const valid = d >= state.minimum && d <= state.maximum;
      return {
        state: {
          ...state,
          value: valid ? d : state.value,
          buffer: prefix,
          justAutoAdvanced: false,
          freshEntry: false,
          invalid: false,
        },
        committedValue: valid ? d : null,
        move: "none",
        accepted: false,
      };
    }
    if (state.buffer.length === 1) {
      return {
        state: {
          ...state,
          value: state.minimum,
          buffer: "",
          justAutoAdvanced: false,
          freshEntry: true,
          invalid: false,
        },
        committedValue: state.minimum,
        move: "none",
        accepted: false,
      };
    }
    if (state.value !== state.minimum) {
      return {
        state: {
          ...state,
          value: state.minimum,
          buffer: "",
          justAutoAdvanced: false,
          freshEntry: true,
          invalid: false,
        },
        committedValue: state.minimum,
        move: "none",
        accepted: false,
      };
    }
    return {
      state: { ...state, justAutoAdvanced: false, freshEntry: true, invalid: false },
      committedValue: null,
      move: hasPrevious ? "previous" : "none",
      accepted: false,
    };
  }

  if (key === "Enter") {
    const flushed = blurSegment(state);
    if (flushed.state.invalid) return flushed;
    return { ...flushed, accepted: true };
  }

  return { state, committedValue: null, move: "none", accepted: false };
}

// ---------------------------------------------------------------------------
// Alarm time input controller: supports seamless HMM / HHMM typing, explicit
// colon/arrow navigation, AM/PM preservation, Backspace corrections, and
// strict invalid-value rejection (never silently clamps invalid times).
// ---------------------------------------------------------------------------

export type AlarmField = "hour" | "minute";

export interface AlarmInputState {
  hour24: number;
  minute: number;
  use24Hour: boolean;
  focusedField: AlarmField;
  mode: "idle" | "stream" | "segment";
  streamDigits: string;
  baseDisplayHour: number;
  baseMinute: number;
  hourBuffer: string;
  minuteBuffer: string;
  hourInvalid: boolean;
  minuteInvalid: boolean;
  justAutoAdvanced: boolean;
  freshMinuteEntry: boolean;
  freshHourEntry: boolean;
  submitAttempted: boolean;
}

export interface AlarmInputView {
  hourText: string;
  minuteText: string;
  hour24: number;
  minute: number;
  isPm: boolean;
  valid: boolean;
  hourInvalid: boolean;
  minuteInvalid: boolean;
  showHourError: boolean;
  showMinuteError: boolean;
  errorMessage: string;
}

function toDisplayHour(hour24: number, use24Hour: boolean): number {
  const h = Math.max(0, Math.min(23, Math.floor(hour24)));
  return use24Hour ? h : (h % 12) || 12;
}

function toHour24(displayHour: number, isPm: boolean, use24Hour: boolean): number {
  if (use24Hour) return displayHour;
  const base = displayHour % 12;
  return isPm ? base + 12 : base;
}

export function createAlarmInputState(hour24: number, minute: number, use24Hour: boolean): AlarmInputState {
  const h = Math.max(0, Math.min(23, Math.floor(hour24)));
  const m = Math.max(0, Math.min(59, Math.floor(minute)));
  return {
    hour24: h,
    minute: m,
    use24Hour,
    focusedField: "hour",
    mode: "idle",
    streamDigits: "",
    baseDisplayHour: toDisplayHour(h, use24Hour),
    baseMinute: m,
    hourBuffer: "",
    minuteBuffer: "",
    hourInvalid: false,
    minuteInvalid: false,
    justAutoAdvanced: false,
    freshMinuteEntry: true,
    freshHourEntry: true,
    submitAttempted: false,
  };
}

export function setAlarmInputFormat(state: AlarmInputState, use24Hour: boolean): AlarmInputState {
  if (state.use24Hour === use24Hour) return state;
  return createAlarmInputState(state.hour24, state.minute, use24Hour);
}

export function setAlarmInputPm(state: AlarmInputState, isPm: boolean): AlarmInputState {
  const nextHour24 = (state.hour24 % 12) + (isPm ? 12 : 0);
  return { ...state, hour24: nextHour24 };
}

export function stepAlarmField(state: AlarmInputState, field: AlarmField, delta: number): AlarmInputState {
  const nextHour24 = field === "hour" ? (state.hour24 + delta + 24) % 24 : state.hour24;
  const nextMinute = field === "minute" ? (state.minute + delta + 60) % 60 : state.minute;
  return {
    ...createAlarmInputState(nextHour24, nextMinute, state.use24Hour),
    focusedField: field,
  };
}

export function focusAlarmField(state: AlarmInputState, field: AlarmField): AlarmInputState {
  if (state.mode === "stream") {
    if (field === "minute") {
      // Transition stream digits (1-2 digits) into Hour, focusing Minute.
      return transitionStreamToMinute(state, false);
    }
    return { ...state, focusedField: "hour" };
  }
  return {
    ...state,
    focusedField: field,
    justAutoAdvanced: false,
    freshHourEntry: field === "hour" ? !state.hourInvalid : state.freshHourEntry,
    freshMinuteEntry: field === "minute" ? !state.minuteInvalid : state.freshMinuteEntry,
  };
}

function evaluateStream(state: AlarmInputState): {
  hourText: string;
  minuteText: string;
  hour24: number;
  minute: number;
  hourValid: boolean;
  minuteValid: boolean;
  isPrefixValid: boolean;
} {
  const d = state.streamDigits;
  const minH = state.use24Hour ? 0 : 1;
  const maxH = state.use24Hour ? 23 : 12;
  const isPm = state.hour24 >= 12;

  if (d.length === 1) {
    const h = parseInt(d, 10);
    const hourValid = h >= minH && h <= maxH;
    // In 12h mode, "0" is a valid prefix of "01".."09"
    const isPrefixValid = hourValid || (!state.use24Hour && h === 0);
    return {
      hourText: state.use24Hour ? "0" + d : d,
      minuteText: pad2(state.baseMinute),
      hour24: hourValid ? toHour24(h, isPm, state.use24Hour) : state.hour24,
      minute: state.baseMinute,
      hourValid,
      minuteValid: true,
      isPrefixValid,
    };
  }

  if (d.length === 2) {
    const h = parseInt(d, 10);
    const hourValid = h >= minH && h <= maxH;
    // Could still be a valid prefix of 3-digit H:MM (e.g. "24" -> "245", "13" in 12h -> "130")
    const first = parseInt(d[0]!, 10);
    const second = parseInt(d[1]!, 10);
    const canBeHmmPrefix = first >= minH && first <= maxH && second <= 5;
    return {
      hourText: d,
      minuteText: pad2(state.baseMinute),
      hour24: hourValid ? toHour24(h, isPm, state.use24Hour) : state.hour24,
      minute: state.baseMinute,
      hourValid,
      minuteValid: true,
      isPrefixValid: hourValid || canBeHmmPrefix,
    };
  }

  if (d.length === 3) {
    const h = parseInt(d[0]!, 10);
    const m = parseInt(d.slice(1), 10);
    const hourValid = h >= minH && h <= maxH;
    const minuteValid = m >= 0 && m <= 59;
    // Could still be a valid prefix of 4-digit HH:MM (e.g. "073" -> "0730", "124" -> "1245")
    const hh = parseInt(d.slice(0, 2), 10);
    const mTens = parseInt(d[2]!, 10);
    const canBeHhmmPrefix = hh >= minH && hh <= maxH && mTens <= 5;
    if (hourValid && minuteValid) {
      return {
        hourText: state.use24Hour ? "0" + d[0]! : d[0]!,
        minuteText: d.slice(1),
        hour24: toHour24(h, isPm, state.use24Hour),
        minute: m,
        hourValid: true,
        minuteValid: true,
        isPrefixValid: true,
      };
    }
    if (canBeHhmmPrefix) {
      return {
        hourText: d.slice(0, 2),
        minuteText: "0" + d[2]!,
        hour24: toHour24(hh, isPm, state.use24Hour),
        minute: mTens,
        hourValid: false,
        minuteValid: false,
        isPrefixValid: true,
      };
    }
    return {
      hourText: state.use24Hour ? "0" + d[0]! : d[0]!,
      minuteText: d.slice(1),
      hour24: hourValid ? toHour24(h, isPm, state.use24Hour) : state.hour24,
      minute: state.minute,
      hourValid,
      minuteValid,
      isPrefixValid: false,
    };
  }

  // 4 digits: HH:MM
  const h = parseInt(d.slice(0, 2), 10);
  const m = parseInt(d.slice(2, 4), 10);
  const hourValid = h >= minH && h <= maxH;
  const minuteValid = m >= 0 && m <= 59;
  return {
    hourText: state.use24Hour ? d.slice(0, 2) : (hourValid ? String(h) : d.slice(0, 2)),
    minuteText: d.slice(2, 4),
    hour24: hourValid ? toHour24(h, isPm, state.use24Hour) : state.hour24,
    minute: minuteValid ? m : state.minute,
    hourValid,
    minuteValid,
    isPrefixValid: false,
  };
}

function transitionStreamToMinute(state: AlarmInputState, autoAdvanced: boolean): AlarmInputState {
  const d = state.streamDigits;
  const minH = state.use24Hour ? 0 : 1;
  const maxH = state.use24Hour ? 23 : 12;
  const isPm = state.hour24 >= 12;

  if (d.length === 1 || d.length === 2) {
    const h = parseInt(d, 10);
    const hourValid = h >= minH && h <= maxH;
    return {
      ...state,
      mode: "segment",
      streamDigits: "",
      focusedField: "minute",
      hour24: hourValid ? toHour24(h, isPm, state.use24Hour) : state.hour24,
      hourBuffer: hourValid ? "" : d,
      hourInvalid: !hourValid,
      minuteBuffer: "",
      minuteInvalid: false,
      justAutoAdvanced: autoAdvanced,
      freshMinuteEntry: true,
      freshHourEntry: hourValid,
    };
  }

  const evalRes = evaluateStream(state);
  return {
    ...state,
    mode: "segment",
    streamDigits: "",
    focusedField: "minute",
    hour24: evalRes.hour24,
    minute: evalRes.minute,
    hourBuffer: evalRes.hourValid ? "" : evalRes.hourText,
    minuteBuffer: evalRes.minuteValid ? "" : evalRes.minuteText,
    hourInvalid: !evalRes.hourValid,
    minuteInvalid: !evalRes.minuteValid,
    justAutoAdvanced: autoAdvanced,
    freshMinuteEntry: evalRes.minuteValid,
    freshHourEntry: evalRes.hourValid,
  };
}

export function getAlarmInputView(state: AlarmInputState): AlarmInputView {
  const minH = state.use24Hour ? 0 : 1;
  const maxH = state.use24Hour ? 23 : 12;
  const isPm = state.hour24 >= 12;

  if (state.mode === "stream" && state.streamDigits.length > 0) {
    const ev = evaluateStream(state);
    const valid = ev.hourValid && ev.minuteValid;
    const showErr = !valid && (!ev.isPrefixValid || state.submitAttempted);
    const showHourError = showErr && !ev.hourValid;
    const showMinuteError = showErr && !ev.minuteValid;
    let errorMessage = "";
    if (showHourError) errorMessage = state.use24Hour ? "Hours must be 00–23" : "Hours must be 1–12";
    else if (showMinuteError) errorMessage = "Minutes must be 00–59";
    return {
      hourText: ev.hourText,
      minuteText: ev.minuteText,
      hour24: ev.hour24,
      minute: ev.minute,
      isPm,
      valid,
      hourInvalid: !ev.hourValid,
      minuteInvalid: !ev.minuteValid,
      showHourError,
      showMinuteError,
      errorMessage,
    };
  }

  let hourText = state.use24Hour ? pad2(state.hour24) : String(toDisplayHour(state.hour24, false));
  let hourValid = !state.hourInvalid;
  let hour24 = state.hour24;
  if (state.hourBuffer.length === 2) {
    hourText = state.hourBuffer;
    const h = parseInt(state.hourBuffer, 10);
    hourValid = h >= minH && h <= maxH;
    if (hourValid) hour24 = toHour24(h, isPm, state.use24Hour);
  } else if (state.hourBuffer.length === 1) {
    hourText = state.use24Hour ? "0" + state.hourBuffer : state.hourBuffer;
    const h = parseInt(state.hourBuffer, 10);
    hourValid = h >= minH && h <= maxH;
    if (hourValid) hour24 = toHour24(h, isPm, state.use24Hour);
  }

  let minuteText = pad2(state.minute);
  let minuteValid = !state.minuteInvalid;
  let minute = state.minute;
  if (state.minuteBuffer.length === 2) {
    minuteText = state.minuteBuffer;
    const m = parseInt(state.minuteBuffer, 10);
    minuteValid = m >= 0 && m <= 59;
    if (minuteValid) minute = m;
  } else if (state.minuteBuffer.length === 1) {
    minuteText = "0" + state.minuteBuffer;
    const m = parseInt(state.minuteBuffer, 10);
    minuteValid = m >= 0 && m <= 59;
    if (minuteValid) minute = m;
  }

  const showHourError = !hourValid && (state.hourInvalid || state.submitAttempted || state.hourBuffer.length === 2);
  const showMinuteError = !minuteValid && (state.minuteInvalid || state.submitAttempted || state.minuteBuffer.length === 2);
  let errorMessage = "";
  if (showHourError) errorMessage = state.use24Hour ? "Hours must be 00–23" : "Hours must be 1–12";
  else if (showMinuteError) errorMessage = "Minutes must be 00–59";

  return {
    hourText,
    minuteText,
    hour24,
    minute,
    isPm,
    valid: hourValid && minuteValid,
    hourInvalid: !hourValid,
    minuteInvalid: !minuteValid,
    showHourError,
    showMinuteError,
    errorMessage,
  };
}

export function handleAlarmKey(
  state: AlarmInputState,
  key: string,
): { state: AlarmInputState; accepted: boolean } {
  const minH = state.use24Hour ? 0 : 1;
  const maxH = state.use24Hour ? 23 : 12;
  const isPm = state.hour24 >= 12;

  if (isSingleDigit(key)) {
    // Starting from Hour (idle or fresh hour or active stream): accumulate continuous HMM/HHMM stream.
    if (state.focusedField === "hour" && (state.mode === "idle" || state.mode === "stream" || state.freshHourEntry)) {
      const baseDisplayHour = state.mode === "stream" ? state.baseDisplayHour : toDisplayHour(state.hour24, state.use24Hour);
      const baseMinute = state.mode === "stream" ? state.baseMinute : state.minute;
      const nextDigits = (state.mode === "stream" ? state.streamDigits : "") + key;

      if (nextDigits.length < 4) {
        const next: AlarmInputState = {
          ...state,
          mode: "stream",
          focusedField: "hour",
          streamDigits: nextDigits,
          baseDisplayHour,
          baseMinute,
          hourBuffer: "",
          minuteBuffer: "",
          hourInvalid: false,
          minuteInvalid: false,
          justAutoAdvanced: false,
          freshHourEntry: false,
          submitAttempted: false,
        };
        const ev = evaluateStream(next);
        return {
          state: {
            ...next,
            hour24: ev.hourValid ? ev.hour24 : next.hour24,
            minute: ev.minuteValid ? ev.minute : next.minute,
          },
          accepted: false,
        };
      }

      // 4th digit completes HH:MM.
      const completedStream: AlarmInputState = {
        ...state,
        mode: "stream",
        streamDigits: nextDigits.slice(0, 4),
        baseDisplayHour,
        baseMinute,
        submitAttempted: false,
      };
      const ev = evaluateStream(completedStream);
      if (ev.hourValid && ev.minuteValid) {
        return {
          state: {
            ...completedStream,
            mode: "segment",
            streamDigits: "",
            focusedField: "minute",
            hour24: ev.hour24,
            minute: ev.minute,
            hourBuffer: "",
            minuteBuffer: "",
            hourInvalid: false,
            minuteInvalid: false,
            justAutoAdvanced: true,
            freshMinuteEntry: true,
            freshHourEntry: true,
          },
          accepted: false,
        };
      }
      // Invalid 4-digit time (e.g. 0768 or 2500 or 1300 in 12h): stay visibly invalid!
      return {
        state: {
          ...completedStream,
          mode: "segment",
          streamDigits: "",
          focusedField: !ev.hourValid ? "hour" : "minute",
          hour24: ev.hour24,
          minute: ev.minute,
          hourBuffer: ev.hourValid ? "" : ev.hourText,
          minuteBuffer: ev.minuteValid ? "" : ev.minuteText,
          hourInvalid: !ev.hourValid,
          minuteInvalid: !ev.minuteValid,
          justAutoAdvanced: false,
          freshMinuteEntry: ev.minuteValid,
          freshHourEntry: ev.hourValid,
        },
        accepted: false,
      };
    }

    // Explicit segment editing on Hour (e.g., returned via Left or editing an invalid hour buffer)
    if (state.focusedField === "hour") {
      const startFresh = state.freshHourEntry || state.hourBuffer.length === 0 || state.hourBuffer.length >= 2;
      if (startFresh) {
        const d = parseInt(key, 10);
        const valid = d >= minH && d <= maxH;
        return {
          state: {
            ...state,
            mode: "segment",
            hour24: valid ? toHour24(d, isPm, state.use24Hour) : state.hour24,
            hourBuffer: key,
            hourInvalid: false,
            justAutoAdvanced: false,
            freshHourEntry: false,
            submitAttempted: false,
          },
          accepted: false,
        };
      }
      const combinedStr = state.hourBuffer + key;
      const combined = parseInt(combinedStr, 10);
      if (combined >= minH && combined <= maxH) {
        return {
          state: {
            ...state,
            mode: "segment",
            focusedField: "minute",
            hour24: toHour24(combined, isPm, state.use24Hour),
            hourBuffer: "",
            hourInvalid: false,
            justAutoAdvanced: true,
            freshHourEntry: true,
            freshMinuteEntry: !state.minuteInvalid,
            submitAttempted: false,
          },
          accepted: false,
        };
      }
      return {
        state: {
          ...state,
          mode: "segment",
          hourBuffer: combinedStr,
          hourInvalid: true,
          justAutoAdvanced: false,
          freshHourEntry: false,
          submitAttempted: false,
        },
        accepted: false,
      };
    }

    // Explicit segment editing on Minute
    const startFresh = state.freshMinuteEntry || state.minuteBuffer.length === 0 || state.minuteBuffer.length >= 2;
    if (startFresh) {
      const d = parseInt(key, 10);
      return {
        state: {
          ...state,
          mode: "segment",
          minute: d,
          minuteBuffer: key,
          minuteInvalid: false,
          justAutoAdvanced: false,
          freshMinuteEntry: false,
          submitAttempted: false,
        },
        accepted: false,
      };
    }
    const combinedStr = state.minuteBuffer + key;
    const combined = parseInt(combinedStr, 10);
    if (combined >= 0 && combined <= 59) {
      return {
        state: {
          ...state,
          mode: "segment",
          minute: combined,
          minuteBuffer: "",
          minuteInvalid: false,
          justAutoAdvanced: false,
          freshMinuteEntry: true,
          submitAttempted: false,
        },
        accepted: false,
      };
    }
    return {
      state: {
        ...state,
        mode: "segment",
        minuteBuffer: combinedStr,
        minuteInvalid: true,
        justAutoAdvanced: false,
        freshMinuteEntry: false,
        submitAttempted: false,
      },
      accepted: false,
    };
  }

  if (key === ":" || key === "Right") {
    if (state.justAutoAdvanced && state.focusedField === "minute") {
      return { state: { ...state, justAutoAdvanced: false }, accepted: false };
    }
    if (state.mode === "stream") {
      return { state: transitionStreamToMinute(state, false), accepted: false };
    }
    if (state.focusedField === "hour") {
      if (state.hourBuffer.length > 0) {
        const h = parseInt(state.hourBuffer, 10);
        const hourValid = h >= minH && h <= maxH;
        return {
          state: {
            ...state,
            mode: "segment",
            focusedField: "minute",
            hour24: hourValid ? toHour24(h, isPm, state.use24Hour) : state.hour24,
            hourBuffer: hourValid ? "" : state.hourBuffer,
            hourInvalid: !hourValid,
            justAutoAdvanced: false,
            freshHourEntry: hourValid,
            freshMinuteEntry: !state.minuteInvalid,
          },
          accepted: false,
        };
      }
      return {
        state: {
          ...state,
          mode: "segment",
          focusedField: "minute",
          justAutoAdvanced: false,
          freshMinuteEntry: !state.minuteInvalid,
        },
        accepted: false,
      };
    }
    return { state, accepted: false };
  }

  if (key === "Left") {
    if (state.focusedField === "minute") {
      if (state.minuteBuffer.length > 0) {
        const m = parseInt(state.minuteBuffer, 10);
        if (!(m >= 0 && m <= 59)) {
          return { state: { ...state, minuteInvalid: true, submitAttempted: true }, accepted: false };
        }
        return {
          state: {
            ...state,
            mode: "segment",
            focusedField: "hour",
            minute: m,
            minuteBuffer: "",
            minuteInvalid: false,
            justAutoAdvanced: false,
            freshMinuteEntry: true,
            freshHourEntry: !state.hourInvalid,
          },
          accepted: false,
        };
      }
      if (state.minuteInvalid) return { state, accepted: false };
      return {
        state: {
          ...state,
          mode: "segment",
          focusedField: "hour",
          justAutoAdvanced: false,
          freshHourEntry: !state.hourInvalid,
        },
        accepted: false,
      };
    }
    return { state, accepted: false };
  }

  if (key === "Backspace" || key === "Delete") {
    if (state.mode === "stream") {
      const nextDigits = state.streamDigits.slice(0, -1);
      if (nextDigits.length === 0) {
        return {
          state: {
            ...createAlarmInputState(
              toHour24(state.baseDisplayHour, isPm, state.use24Hour),
              state.baseMinute,
              state.use24Hour,
            ),
            focusedField: "hour",
          },
          accepted: false,
        };
      }
      const next: AlarmInputState = {
        ...state,
        streamDigits: nextDigits,
        submitAttempted: false,
      };
      const ev = evaluateStream(next);
      return {
        state: {
          ...next,
          hour24: ev.hourValid ? ev.hour24 : next.hour24,
          minute: ev.minuteValid ? ev.minute : next.minute,
        },
        accepted: false,
      };
    }

    if (state.focusedField === "minute") {
      if (state.minuteBuffer.length === 2) {
        const prefix = state.minuteBuffer.slice(0, 1);
        const m = parseInt(prefix, 10);
        return {
          state: {
            ...state,
            minute: m,
            minuteBuffer: prefix,
            minuteInvalid: false,
            justAutoAdvanced: false,
            freshMinuteEntry: false,
            submitAttempted: false,
          },
          accepted: false,
        };
      }
      if (state.minuteBuffer.length === 1 || state.minute !== 0) {
        return {
          state: {
            ...state,
            minute: 0,
            minuteBuffer: "",
            minuteInvalid: false,
            justAutoAdvanced: false,
            freshMinuteEntry: true,
            submitAttempted: false,
          },
          accepted: false,
        };
      }
      return {
        state: {
          ...state,
          focusedField: "hour",
          justAutoAdvanced: false,
          freshHourEntry: !state.hourInvalid,
          submitAttempted: false,
        },
        accepted: false,
      };
    }

    // Backspace on Hour in segment/idle mode
    if (state.hourBuffer.length === 2) {
      const prefix = state.hourBuffer.slice(0, 1);
      const h = parseInt(prefix, 10);
      const valid = h >= minH && h <= maxH;
      return {
        state: {
          ...state,
          hour24: valid ? toHour24(h, isPm, state.use24Hour) : state.hour24,
          hourBuffer: prefix,
          hourInvalid: false,
          freshHourEntry: false,
          submitAttempted: false,
        },
        accepted: false,
      };
    }
    const resetHour24 = toHour24(minH, isPm, state.use24Hour);
    return {
      state: {
        ...state,
        mode: "segment",
        hour24: resetHour24,
        hourBuffer: "",
        hourInvalid: false,
        freshHourEntry: true,
        submitAttempted: false,
      },
      accepted: false,
    };
  }

  if (key === "Enter") {
    const view = getAlarmInputView({ ...state, submitAttempted: true });
    if (!view.valid) {
      return { state: { ...state, submitAttempted: true }, accepted: false };
    }
    return {
      state: {
        ...createAlarmInputState(view.hour24, view.minute, state.use24Hour),
        focusedField: state.focusedField,
      },
      accepted: true,
    };
  }

  return { state, accepted: false };
}
