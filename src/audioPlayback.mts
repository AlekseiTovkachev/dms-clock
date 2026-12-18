import type { ClockSettings, RingMode } from "./types.mjs";
import { getDefaultSoundPath, resolveTestSoundPath } from "./settings.mjs";

export const AUDIO_LOOP_DELAY_MS = 250;

export interface AudioRunnerHandle {
  stop(): void;
}

export interface AudioRunner {
  spawn(command: string[], onExit: (exitCode: number) => void): AudioRunnerHandle | null;
  schedule?(delayMs: number, fn: () => void): () => void;
}

export interface AudioPlaybackCallbacks {
  onStateChange?(state: { playing: boolean; sound: string }): void;
  onChimeFinished?(alertId: string): void;
  onFallbackToDefault?(requestedSound: string, fallbackSound: string): void;
  onPlaybackFailed?(sound: string): void;
}

export interface AudioPlaybackSync {
  playing: boolean;
  mode: RingMode;
  sound: string;
  alertId?: string;
}

export interface AudioPlaybackController {
  sync(effect: AudioPlaybackSync): void;
  playPreview(target: string | null | undefined, settings?: ClockSettings | null): string;
  stop(): void;
  isPlaying(): boolean;
  currentSound(): string;
}

export function createAudioPlayback(
  runner: AudioRunner,
  callbacks?: AudioPlaybackCallbacks,
  options?: { defaultSoundPath?: string; loopDelayMs?: number },
): AudioPlaybackController {
  const defaultSound = options?.defaultSoundPath || getDefaultSoundPath("alarm");
  const loopDelayMs = options?.loopDelayMs ?? AUDIO_LOOP_DELAY_MS;

  let playing = false;
  let mode: RingMode = "silent";
  let sound = "";
  let alertId = "";
  let usingFallbackPlayer = false;
  let usingFallbackSound = false;
  let gen = 0;
  let activeHandle: AudioRunnerHandle | null = null;
  let cancelLoopTimer: (() => void) | null = null;

  const clearTimer = (): void => {
    if (cancelLoopTimer) {
      const cancel = cancelLoopTimer;
      cancelLoopTimer = null;
      cancel();
    }
  };

  const stopActiveHandle = (): void => {
    if (activeHandle) {
      const handle = activeHandle;
      activeHandle = null;
      handle.stop();
    }
  };

  const setIdle = (): void => {
    const wasPlaying = playing || sound !== "";
    playing = false;
    mode = "silent";
    sound = "";
    alertId = "";
    usingFallbackPlayer = false;
    usingFallbackSound = false;
    if (wasPlaying) callbacks?.onStateChange?.({ playing: false, sound: "" });
  };

  const launch = (): void => {
    if (!playing || !sound) return;
    stopActiveHandle();
    const player = usingFallbackPlayer ? "paplay" : "pw-play";
    const targetSound = usingFallbackSound ? defaultSound : sound;
    const launchGen = ++gen;
    const handle = runner.spawn([player, targetSound], (exitCode) => {
      if (launchGen !== gen || !playing) return;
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
          callbacks?.onFallbackToDefault?.(sound, defaultSound);
          launch();
          return;
        }
        const failedMode = mode;
        const failedAlertId = alertId;
        const failedSound = sound;
        setIdle();
        callbacks?.onPlaybackFailed?.(failedSound);
        if (failedMode === "chime" && failedAlertId) callbacks?.onChimeFinished?.(failedAlertId);
        return;
      }

      if (mode === "loop") {
        clearTimer();
        const loopGen = gen;
        if (runner.schedule) {
          cancelLoopTimer = runner.schedule(loopDelayMs, () => {
            cancelLoopTimer = null;
            if (loopGen === gen && playing && mode === "loop") launch();
          });
        } else {
          launch();
        }
      } else if (mode === "chime") {
        const finishedAlertId = alertId;
        setIdle();
        if (finishedAlertId) callbacks?.onChimeFinished?.(finishedAlertId);
      }
    });

    if (!handle) {
      const failedMode = mode;
      const failedAlertId = alertId;
      const failedSound = sound;
      setIdle();
      callbacks?.onPlaybackFailed?.(failedSound);
      if (failedMode === "chime" && failedAlertId) callbacks?.onChimeFinished?.(failedAlertId);
      return;
    }
    activeHandle = handle;
  };

  const stop = (): void => {
    gen += 1;
    clearTimer();
    stopActiveHandle();
    setIdle();
  };

  const sync = (effect: AudioPlaybackSync): void => {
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
    callbacks?.onStateChange?.({ playing: true, sound });
    launch();
  };

  const playPreview = (target: string | null | undefined, settings?: ClockSettings | null): string => {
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
