import { getDefaultSoundPath, resolveTestSoundPath } from "./settings.mjs";
export const AUDIO_LOOP_DELAY_MS = 250;
export function createAudioPlayback(runner, callbacks, options) {
    var _a;
    const defaultSound = (options === null || options === void 0 ? void 0 : options.defaultSoundPath) || getDefaultSoundPath("alarm");
    const loopDelayMs = (_a = options === null || options === void 0 ? void 0 : options.loopDelayMs) !== null && _a !== void 0 ? _a : AUDIO_LOOP_DELAY_MS;
    let playing = false;
    let mode = "silent";
    let sound = "";
    let alertId = "";
    let usingFallbackPlayer = false;
    let usingFallbackSound = false;
    let gen = 0;
    let activeHandle = null;
    let cancelLoopTimer = null;
    const clearTimer = () => {
        if (cancelLoopTimer) {
            const cancel = cancelLoopTimer;
            cancelLoopTimer = null;
            cancel();
        }
    };
    const stopActiveHandle = () => {
        if (activeHandle) {
            const handle = activeHandle;
            activeHandle = null;
            handle.stop();
        }
    };
    const setIdle = () => {
        var _a;
        const wasPlaying = playing || sound !== "";
        playing = false;
        mode = "silent";
        sound = "";
        alertId = "";
        usingFallbackPlayer = false;
        usingFallbackSound = false;
        if (wasPlaying)
            (_a = callbacks === null || callbacks === void 0 ? void 0 : callbacks.onStateChange) === null || _a === void 0 ? void 0 : _a.call(callbacks, { playing: false, sound: "" });
    };
    const launch = () => {
        var _a, _b;
        if (!playing || !sound)
            return;
        stopActiveHandle();
        const player = usingFallbackPlayer ? "paplay" : "pw-play";
        const targetSound = usingFallbackSound ? defaultSound : sound;
        const launchGen = ++gen;
        const handle = runner.spawn([player, targetSound], (exitCode) => {
            var _a, _b, _c, _d;
            if (launchGen !== gen || !playing)
                return;
            activeHandle = null;
            if (exitCode !== 0) {
                if (!usingFallbackPlayer) {
                    usingFallbackPlayer = true;
                    launch();
                    return;
                }
                if (!usingFallbackSound && sound !== defaultSound) {
                    usingFallbackPlayer = false;
                    usingFallbackSound = true;
                    (_a = callbacks === null || callbacks === void 0 ? void 0 : callbacks.onFallbackToDefault) === null || _a === void 0 ? void 0 : _a.call(callbacks, sound, defaultSound);
                    launch();
                    return;
                }
                const failedMode = mode;
                const failedAlertId = alertId;
                const failedSound = sound;
                setIdle();
                (_b = callbacks === null || callbacks === void 0 ? void 0 : callbacks.onPlaybackFailed) === null || _b === void 0 ? void 0 : _b.call(callbacks, failedSound);
                if (failedMode === "chime" && failedAlertId)
                    (_c = callbacks === null || callbacks === void 0 ? void 0 : callbacks.onChimeFinished) === null || _c === void 0 ? void 0 : _c.call(callbacks, failedAlertId);
                return;
            }
            if (mode === "loop") {
                clearTimer();
                const loopGen = gen;
                if (runner.schedule) {
                    cancelLoopTimer = runner.schedule(loopDelayMs, () => {
                        cancelLoopTimer = null;
                        if (loopGen === gen && playing && mode === "loop")
                            launch();
                    });
                }
                else {
                    launch();
                }
            }
            else if (mode === "chime") {
                const finishedAlertId = alertId;
                setIdle();
                if (finishedAlertId)
                    (_d = callbacks === null || callbacks === void 0 ? void 0 : callbacks.onChimeFinished) === null || _d === void 0 ? void 0 : _d.call(callbacks, finishedAlertId);
            }
        });
        if (!handle) {
            const failedMode = mode;
            const failedAlertId = alertId;
            const failedSound = sound;
            setIdle();
            (_a = callbacks === null || callbacks === void 0 ? void 0 : callbacks.onPlaybackFailed) === null || _a === void 0 ? void 0 : _a.call(callbacks, failedSound);
            if (failedMode === "chime" && failedAlertId)
                (_b = callbacks === null || callbacks === void 0 ? void 0 : callbacks.onChimeFinished) === null || _b === void 0 ? void 0 : _b.call(callbacks, failedAlertId);
            return;
        }
        activeHandle = handle;
    };
    const stop = () => {
        gen += 1;
        clearTimer();
        stopActiveHandle();
        setIdle();
    };
    const sync = (effect) => {
        var _a;
        if (!effect.playing || effect.mode === "silent" || !effect.sound) {
            stop();
            return;
        }
        clearTimer();
        stopActiveHandle();
        playing = true;
        mode = effect.mode;
        sound = effect.sound;
        alertId = effect.alertId || "";
        usingFallbackPlayer = false;
        usingFallbackSound = false;
        (_a = callbacks === null || callbacks === void 0 ? void 0 : callbacks.onStateChange) === null || _a === void 0 ? void 0 : _a.call(callbacks, { playing: true, sound });
        launch();
    };
    const playPreview = (target, settings) => {
        const resolved = resolveTestSoundPath(target || "alarm", settings);
        sync({ playing: true, mode: "chime", sound: resolved });
        return resolved;
    };
    return {
        sync,
        playPreview,
        stop,
        isPlaying: () => playing,
        currentSound: () => sound,
    };
}
