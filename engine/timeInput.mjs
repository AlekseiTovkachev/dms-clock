// Pure keyboard state machines for DigitStepper (Timer HH:MM:SS) and Alarm (HMM/HHMM + 12h/24h).
const pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, "0");
const clampInt = (n, min, max) => Math.max(min, Math.min(max, Math.floor(n)));
const isSingleDigit = (s) => s.length === 1 && s >= "0" && s <= "9";
const segRes = (state, patch, committedValue = null, move = "none", accepted = false) => ({ state: patch ? Object.assign(Object.assign({}, state), patch) : state, committedValue, move, accepted });
export function createSegmentState(opts) {
    var _a, _b;
    const minimum = (_a = opts.minimum) !== null && _a !== void 0 ? _a : 0;
    const maximum = (_b = opts.maximum) !== null && _b !== void 0 ? _b : 59;
    return {
        value: clampInt(opts.value, minimum, maximum),
        minimum,
        maximum,
        zeroPad: opts.zeroPad !== false,
        buffer: "",
        justAutoAdvanced: false,
        freshEntry: true,
        invalid: false,
    };
}
export function formatSegmentValue(value, minimum, maximum, zeroPad) {
    const clamped = clampInt(value, minimum, maximum);
    return zeroPad && clamped < 10 ? "0" + clamped : String(clamped);
}
export function getSegmentDisplayText(state) {
    if (state.buffer.length === 2)
        return state.buffer;
    if (state.buffer.length === 1)
        return state.zeroPad ? "0" + state.buffer : state.buffer;
    return formatSegmentValue(state.value, state.minimum, state.maximum, state.zeroPad);
}
export function focusSegment(state, autoAdvanced = false) {
    return Object.assign(Object.assign({}, state), { buffer: state.invalid ? state.buffer : "", justAutoAdvanced: autoAdvanced, freshEntry: !state.invalid });
}
export function blurSegment(state) {
    if (!state.buffer)
        return segRes(state, { justAutoAdvanced: false, freshEntry: true });
    const parsed = parseInt(state.buffer, 10);
    if (isFinite(parsed) && parsed >= state.minimum && parsed <= state.maximum) {
        return segRes(state, { value: parsed, buffer: "", justAutoAdvanced: false, freshEntry: true, invalid: false }, parsed);
    }
    return segRes(state, { justAutoAdvanced: false, invalid: true });
}
export function stepSegment(state, delta) {
    const span = state.maximum - state.minimum + 1;
    const next = state.minimum + (((state.value - state.minimum + delta) % span) + span) % span;
    return segRes(state, { value: next, buffer: "", justAutoAdvanced: false, freshEntry: true, invalid: false }, next);
}
export function handleSegmentKey(state, key, hasNext, hasPrevious) {
    const inRange = (n) => n >= state.minimum && n <= state.maximum;
    if (isSingleDigit(key)) {
        if (state.freshEntry || state.buffer.length === 0 || state.buffer.length >= 2) {
            const d = parseInt(key, 10);
            const valid = inRange(d);
            return segRes(state, { value: valid ? d : state.value, buffer: key, justAutoAdvanced: false, freshEntry: false, invalid: false }, valid ? d : null);
        }
        const combinedStr = state.buffer + key;
        const combined = parseInt(combinedStr, 10);
        if (inRange(combined)) {
            return segRes(state, { value: combined, buffer: "", justAutoAdvanced: false, freshEntry: true, invalid: false }, combined, hasNext ? "next" : "none");
        }
        // Invalid 2-digit entry (e.g. 68 in minutes/seconds): flag error, never clamp silently.
        return segRes(state, { buffer: combinedStr, justAutoAdvanced: false, freshEntry: false, invalid: true });
    }
    if (key === ":" || key === "Right") {
        if (state.justAutoAdvanced)
            return segRes(state, { justAutoAdvanced: false });
        if (!hasNext)
            return segRes(state);
        const flushed = blurSegment(state);
        return flushed.state.invalid ? flushed : Object.assign(Object.assign({}, flushed), { move: "next" });
    }
    if (key === "Left") {
        if (!hasPrevious)
            return segRes(state);
        const flushed = blurSegment(state);
        return flushed.state.invalid ? flushed : Object.assign(Object.assign({}, flushed), { move: "previous" });
    }
    if (key === "Backspace" || key === "Delete") {
        if (state.buffer.length === 2) {
            const prefix = state.buffer.slice(0, 1);
            const d = parseInt(prefix, 10);
            const valid = inRange(d);
            return segRes(state, { value: valid ? d : state.value, buffer: prefix, justAutoAdvanced: false, freshEntry: false, invalid: false }, valid ? d : null);
        }
        if (state.buffer.length === 1 || state.value !== state.minimum) {
            return segRes(state, { value: state.minimum, buffer: "", justAutoAdvanced: false, freshEntry: true, invalid: false }, state.minimum);
        }
        return segRes(state, { justAutoAdvanced: false, freshEntry: true, invalid: false }, null, hasPrevious ? "previous" : "none");
    }
    if (key === "Enter") {
        const flushed = blurSegment(state);
        return flushed.state.invalid ? flushed : Object.assign(Object.assign({}, flushed), { accepted: true });
    }
    return segRes(state);
}
const toDisplayHour = (hour24, use24) => {
    const h = clampInt(hour24, 0, 23);
    return use24 ? h : (h % 12) || 12;
};
const toHour24 = (displayHour, isPm, use24) => use24 ? displayHour : (displayHour % 12) + (isPm ? 12 : 0);
const hourBounds = (use24) => (use24 ? [0, 23] : [1, 12]);
const alarmError = (use24, showHour, showMinute) => showHour ? (use24 ? "Hours must be 00–23" : "Hours must be 1–12") : showMinute ? "Minutes must be 00–59" : "";
export function createAlarmInputState(hour24, minute, use24Hour) {
    const h = clampInt(hour24, 0, 23);
    const m = clampInt(minute, 0, 59);
    return {
        hour24: h, minute: m, use24Hour, focusedField: "hour", mode: "idle", streamDigits: "",
        baseDisplayHour: toDisplayHour(h, use24Hour), baseMinute: m,
        hourBuffer: "", minuteBuffer: "", hourInvalid: false, minuteInvalid: false,
        justAutoAdvanced: false, freshMinuteEntry: true, freshHourEntry: true, submitAttempted: false,
    };
}
export const setAlarmInputFormat = (state, use24Hour) => state.use24Hour === use24Hour ? state : createAlarmInputState(state.hour24, state.minute, use24Hour);
export const setAlarmInputPm = (state, isPm) => (Object.assign(Object.assign({}, state), { hour24: (state.hour24 % 12) + (isPm ? 12 : 0) }));
export function stepAlarmField(state, field, delta) {
    const nextHour24 = field === "hour" ? (state.hour24 + delta + 24) % 24 : state.hour24;
    const nextMinute = field === "minute" ? (state.minute + delta + 60) % 60 : state.minute;
    return Object.assign(Object.assign({}, createAlarmInputState(nextHour24, nextMinute, state.use24Hour)), { focusedField: field });
}
export function focusAlarmField(state, field) {
    if (state.mode === "stream") {
        return field === "minute" ? transitionStreamToMinute(state, false) : Object.assign(Object.assign({}, state), { focusedField: "hour" });
    }
    return Object.assign(Object.assign({}, state), { focusedField: field, justAutoAdvanced: false, freshHourEntry: field === "hour" ? !state.hourInvalid : state.freshHourEntry, freshMinuteEntry: field === "minute" ? !state.minuteInvalid : state.freshMinuteEntry });
}
function evaluateStream(state) {
    const d = state.streamDigits;
    const [minH, maxH] = hourBounds(state.use24Hour);
    const isPm = state.hour24 >= 12;
    const validH = (n) => n >= minH && n <= maxH;
    const fmtH1 = (ch) => (state.use24Hour ? "0" + ch : ch);
    if (d.length <= 2) {
        const h = parseInt(d, 10);
        const hourValid = validH(h);
        const isPrefixValid = hourValid || (d.length === 1
            ? !state.use24Hour && h === 0
            : validH(parseInt(d[0], 10)) && parseInt(d[1], 10) <= 5);
        return {
            hourText: d.length === 1 ? fmtH1(d) : d,
            minuteText: pad2(state.baseMinute),
            hour24: hourValid ? toHour24(h, isPm, state.use24Hour) : state.hour24,
            minute: state.baseMinute,
            hourValid,
            minuteValid: true,
            isPrefixValid,
        };
    }
    if (d.length === 3) {
        const h = parseInt(d[0], 10);
        const m = parseInt(d.slice(1), 10);
        const hourValid = validH(h);
        const minuteValid = m >= 0 && m <= 59;
        if (hourValid && minuteValid) {
            return { hourText: fmtH1(d[0]), minuteText: d.slice(1), hour24: toHour24(h, isPm, state.use24Hour), minute: m, hourValid: true, minuteValid: true, isPrefixValid: true };
        }
        const hh = parseInt(d.slice(0, 2), 10);
        const mTens = parseInt(d[2], 10);
        if (validH(hh) && mTens <= 5) {
            return { hourText: d.slice(0, 2), minuteText: "0" + d[2], hour24: toHour24(hh, isPm, state.use24Hour), minute: mTens, hourValid: false, minuteValid: false, isPrefixValid: true };
        }
        return { hourText: fmtH1(d[0]), minuteText: d.slice(1), hour24: hourValid ? toHour24(h, isPm, state.use24Hour) : state.hour24, minute: state.minute, hourValid, minuteValid, isPrefixValid: false };
    }
    const h = parseInt(d.slice(0, 2), 10);
    const m = parseInt(d.slice(2, 4), 10);
    const hourValid = validH(h);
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
function transitionStreamToMinute(state, autoAdvanced) {
    const d = state.streamDigits;
    const [minH, maxH] = hourBounds(state.use24Hour);
    if (d.length === 1 || d.length === 2) {
        const h = parseInt(d, 10);
        const hourValid = h >= minH && h <= maxH;
        return Object.assign(Object.assign({}, state), { mode: "segment", streamDigits: "", focusedField: "minute", hour24: hourValid ? toHour24(h, state.hour24 >= 12, state.use24Hour) : state.hour24, hourBuffer: hourValid ? "" : d, hourInvalid: !hourValid, minuteBuffer: "", minuteInvalid: false, justAutoAdvanced: autoAdvanced, freshMinuteEntry: true, freshHourEntry: hourValid });
    }
    const ev = evaluateStream(state);
    return Object.assign(Object.assign({}, state), { mode: "segment", streamDigits: "", focusedField: "minute", hour24: ev.hour24, minute: ev.minute, hourBuffer: ev.hourValid ? "" : ev.hourText, minuteBuffer: ev.minuteValid ? "" : ev.minuteText, hourInvalid: !ev.hourValid, minuteInvalid: !ev.minuteValid, justAutoAdvanced: autoAdvanced, freshMinuteEntry: ev.minuteValid, freshHourEntry: ev.hourValid });
}
function resolveBuffer(buf, min, max, zeroPad, fallbackText, invalidFlag) {
    if (!buf)
        return { text: fallbackText, valid: !invalidFlag, parsed: null };
    const n = parseInt(buf, 10);
    const valid = n >= min && n <= max;
    const text = buf.length === 1 && zeroPad ? "0" + buf : buf;
    return { text, valid, parsed: valid ? n : null };
}
export function getAlarmInputView(state) {
    const [minH, maxH] = hourBounds(state.use24Hour);
    const isPm = state.hour24 >= 12;
    if (state.mode === "stream" && state.streamDigits.length > 0) {
        const ev = evaluateStream(state);
        const valid = ev.hourValid && ev.minuteValid;
        const showErr = !valid && (!ev.isPrefixValid || state.submitAttempted);
        const showHourError = showErr && !ev.hourValid;
        const showMinuteError = showErr && !ev.minuteValid;
        return {
            hourText: ev.hourText, minuteText: ev.minuteText, hour24: ev.hour24, minute: ev.minute, isPm, valid,
            hourInvalid: !ev.hourValid, minuteInvalid: !ev.minuteValid, showHourError, showMinuteError,
            errorMessage: alarmError(state.use24Hour, showHourError, showMinuteError),
        };
    }
    const hFallback = state.use24Hour ? pad2(state.hour24) : String(toDisplayHour(state.hour24, false));
    const h = resolveBuffer(state.hourBuffer, minH, maxH, state.use24Hour, hFallback, state.hourInvalid);
    const m = resolveBuffer(state.minuteBuffer, 0, 59, true, pad2(state.minute), state.minuteInvalid);
    const showHourError = !h.valid && (state.hourInvalid || state.submitAttempted || state.hourBuffer.length === 2);
    const showMinuteError = !m.valid && (state.minuteInvalid || state.submitAttempted || state.minuteBuffer.length === 2);
    return {
        hourText: h.text, minuteText: m.text,
        hour24: h.parsed !== null ? toHour24(h.parsed, isPm, state.use24Hour) : state.hour24,
        minute: m.parsed !== null ? m.parsed : state.minute,
        isPm, valid: h.valid && m.valid, hourInvalid: !h.valid, minuteInvalid: !m.valid,
        showHourError, showMinuteError, errorMessage: alarmError(state.use24Hour, showHourError, showMinuteError),
    };
}
export function handleAlarmKey(state, key) {
    const [minH, maxH] = hourBounds(state.use24Hour);
    const isPm = state.hour24 >= 12;
    const stay = (patch, accepted = false) => ({ state: patch ? Object.assign(Object.assign({}, state), patch) : state, accepted });
    if (isSingleDigit(key)) {
        // Starting from Hour (idle, active stream, or fresh hour): accumulate continuous HMM/HHMM stream.
        if (state.focusedField === "hour" && (state.mode === "idle" || state.mode === "stream" || state.freshHourEntry)) {
            const baseDisplayHour = state.mode === "stream" ? state.baseDisplayHour : toDisplayHour(state.hour24, state.use24Hour);
            const baseMinute = state.mode === "stream" ? state.baseMinute : state.minute;
            const nextDigits = (state.mode === "stream" ? state.streamDigits : "") + key;
            if (nextDigits.length < 4) {
                const next = Object.assign(Object.assign({}, state), { mode: "stream", focusedField: "hour", streamDigits: nextDigits, baseDisplayHour, baseMinute, hourBuffer: "", minuteBuffer: "", hourInvalid: false, minuteInvalid: false, justAutoAdvanced: false, freshHourEntry: false, submitAttempted: false });
                const ev = evaluateStream(next);
                return stay(Object.assign(Object.assign({}, next), { hour24: ev.hourValid ? ev.hour24 : next.hour24, minute: ev.minuteValid ? ev.minute : next.minute }));
            }
            const completed = Object.assign(Object.assign({}, state), { mode: "stream", streamDigits: nextDigits.slice(0, 4), baseDisplayHour, baseMinute, submitAttempted: false });
            const ev = evaluateStream(completed);
            const bothValid = ev.hourValid && ev.minuteValid;
            return stay(Object.assign(Object.assign({}, completed), { mode: "segment", streamDigits: "", focusedField: bothValid ? "minute" : (!ev.hourValid ? "hour" : "minute"), hour24: ev.hour24, minute: ev.minute, hourBuffer: ev.hourValid ? "" : ev.hourText, minuteBuffer: ev.minuteValid ? "" : ev.minuteText, hourInvalid: !ev.hourValid, minuteInvalid: !ev.minuteValid, justAutoAdvanced: bothValid, freshMinuteEntry: ev.minuteValid, freshHourEntry: ev.hourValid }));
        }
        // Explicit segment editing on Hour or Minute.
        const onHour = state.focusedField === "hour";
        const buf = onHour ? state.hourBuffer : state.minuteBuffer;
        const fresh = onHour ? state.freshHourEntry : state.freshMinuteEntry;
        const [min, max] = onHour ? [minH, maxH] : [0, 59];
        const startFresh = fresh || buf.length === 0 || buf.length >= 2;
        const nextStr = startFresh ? key : buf + key;
        const n = parseInt(nextStr, 10);
        const valid = n >= min && n <= max;
        if (startFresh) {
            return stay(onHour
                ? { mode: "segment", hour24: valid ? toHour24(n, isPm, state.use24Hour) : state.hour24, hourBuffer: key, hourInvalid: false, justAutoAdvanced: false, freshHourEntry: false, submitAttempted: false }
                : { mode: "segment", minute: n, minuteBuffer: key, minuteInvalid: false, justAutoAdvanced: false, freshMinuteEntry: false, submitAttempted: false });
        }
        if (valid) {
            return stay(onHour
                ? { mode: "segment", focusedField: "minute", hour24: toHour24(n, isPm, state.use24Hour), hourBuffer: "", hourInvalid: false, justAutoAdvanced: true, freshHourEntry: true, freshMinuteEntry: !state.minuteInvalid, submitAttempted: false }
                : { mode: "segment", minute: n, minuteBuffer: "", minuteInvalid: false, justAutoAdvanced: false, freshMinuteEntry: true, submitAttempted: false });
        }
        return stay(onHour
            ? { mode: "segment", hourBuffer: nextStr, hourInvalid: true, justAutoAdvanced: false, freshHourEntry: false, submitAttempted: false }
            : { mode: "segment", minuteBuffer: nextStr, minuteInvalid: true, justAutoAdvanced: false, freshMinuteEntry: false, submitAttempted: false });
    }
    if (key === ":" || key === "Right") {
        if (state.justAutoAdvanced && state.focusedField === "minute")
            return stay({ justAutoAdvanced: false });
        if (state.mode === "stream")
            return { state: transitionStreamToMinute(state, false), accepted: false };
        if (state.focusedField !== "hour")
            return stay();
        if (!state.hourBuffer)
            return stay({ mode: "segment", focusedField: "minute", justAutoAdvanced: false, freshMinuteEntry: !state.minuteInvalid });
        const h = parseInt(state.hourBuffer, 10);
        const hourValid = h >= minH && h <= maxH;
        return stay({
            mode: "segment", focusedField: "minute",
            hour24: hourValid ? toHour24(h, isPm, state.use24Hour) : state.hour24,
            hourBuffer: hourValid ? "" : state.hourBuffer, hourInvalid: !hourValid,
            justAutoAdvanced: false, freshHourEntry: hourValid, freshMinuteEntry: !state.minuteInvalid,
        });
    }
    if (key === "Left") {
        if (state.focusedField !== "minute")
            return stay();
        if (state.minuteBuffer) {
            const m = parseInt(state.minuteBuffer, 10);
            if (!(m >= 0 && m <= 59))
                return stay({ minuteInvalid: true, submitAttempted: true });
            return stay({ mode: "segment", focusedField: "hour", minute: m, minuteBuffer: "", minuteInvalid: false, justAutoAdvanced: false, freshMinuteEntry: true, freshHourEntry: !state.hourInvalid });
        }
        return state.minuteInvalid ? stay() : stay({ mode: "segment", focusedField: "hour", justAutoAdvanced: false, freshHourEntry: !state.hourInvalid });
    }
    if (key === "Backspace" || key === "Delete") {
        if (state.mode === "stream") {
            const nextDigits = state.streamDigits.slice(0, -1);
            if (!nextDigits) {
                return stay(Object.assign(Object.assign({}, createAlarmInputState(toHour24(state.baseDisplayHour, isPm, state.use24Hour), state.baseMinute, state.use24Hour)), { focusedField: "hour" }));
            }
            const next = Object.assign(Object.assign({}, state), { streamDigits: nextDigits, submitAttempted: false });
            const ev = evaluateStream(next);
            return stay(Object.assign(Object.assign({}, next), { hour24: ev.hourValid ? ev.hour24 : next.hour24, minute: ev.minuteValid ? ev.minute : next.minute }));
        }
        if (state.focusedField === "minute") {
            if (state.minuteBuffer.length === 2) {
                const prefix = state.minuteBuffer.slice(0, 1);
                return stay({ minute: parseInt(prefix, 10), minuteBuffer: prefix, minuteInvalid: false, justAutoAdvanced: false, freshMinuteEntry: false, submitAttempted: false });
            }
            if (state.minuteBuffer.length === 1 || state.minute !== 0) {
                return stay({ minute: 0, minuteBuffer: "", minuteInvalid: false, justAutoAdvanced: false, freshMinuteEntry: true, submitAttempted: false });
            }
            return stay({ focusedField: "hour", justAutoAdvanced: false, freshHourEntry: !state.hourInvalid, submitAttempted: false });
        }
        if (state.hourBuffer.length === 2) {
            const prefix = state.hourBuffer.slice(0, 1);
            const h = parseInt(prefix, 10);
            return stay({ hour24: h >= minH && h <= maxH ? toHour24(h, isPm, state.use24Hour) : state.hour24, hourBuffer: prefix, hourInvalid: false, freshHourEntry: false, submitAttempted: false });
        }
        return stay({ mode: "segment", hour24: toHour24(minH, isPm, state.use24Hour), hourBuffer: "", hourInvalid: false, freshHourEntry: true, submitAttempted: false });
    }
    if (key === "Enter") {
        const view = getAlarmInputView(Object.assign(Object.assign({}, state), { submitAttempted: true }));
        if (!view.valid)
            return stay({ submitAttempted: true });
        return stay(Object.assign(Object.assign({}, createAlarmInputState(view.hour24, view.minute, state.use24Hour)), { focusedField: state.focusedField }), true);
    }
    return stay();
}
