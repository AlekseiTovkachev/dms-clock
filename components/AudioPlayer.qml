import QtQuick
import Quickshell.Io
import qs.Common
import qs.Services
import "../engine/audioPlayback.mjs" as AudioPlaybackMod

QtObject {
    id: root

    property bool showToasts: false
    property bool playing: false
    property string path: ""
    property var _controller: null
    property var _timerCallback: null

    signal chimeFinished(string alertId)

    function _ensureController() {
        if (_controller)
            return _controller;
        _controller = AudioPlaybackMod.createAudioPlayback(
            {
                spawn: (command, onExit) => {
                    // A missing executable emits no Process.exited. env reports it as exit 127.
                    const proc = _processFactory.createObject(root, { command: ["/usr/bin/env", ...command], onExitCb: onExit });
                    if (!proc)
                        return null;
                    proc.running = true;
                    return { stop: () => { proc.running = false; } };
                },
                schedule: (delayMs, fn) => {
                    _timerCallback = fn;
                    _loopTimer.interval = delayMs;
                    _loopTimer.restart();
                    return () => {
                        if (_timerCallback === fn) {
                            _timerCallback = null;
                            _loopTimer.stop();
                        }
                    };
                }
            },
            {
                onStateChange: state => {
                    root.playing = state.playing;
                    root.path = state.sound;
                },
                onChimeFinished: alertId => root.chimeFinished(alertId),
                onFallbackToDefault: () => {
                    if (root.showToasts) {
                        ToastService.showWarning(
                            I18n.trFor("dmsClock", "Could not play selected sound"),
                            I18n.trFor("dmsClock", "Falling back to default alert sound"),
                            "", "dmsClock"
                        );
                    }
                },
                onPlaybackFailed: () => {
                    if (root.showToasts) {
                        ToastService.showError(
                            I18n.trFor("dmsClock", "Clock sound playback failed"),
                            I18n.trFor("dmsClock", "Ensure pw-play or paplay is available"),
                            "", "dmsClock"
                        );
                    }
                }
            }
        );
        return _controller;
    }

    function sync(effect) { _ensureController().sync(effect); }
    function playPreview(target, settings) { return _ensureController().playPreview(target, settings); }
    function stop() { if (_controller) _controller.stop(); }

    Component.onDestruction: stop()

    readonly property Timer _loopTimer: Timer {
        repeat: false
        onTriggered: {
            const fn = root._timerCallback;
            root._timerCallback = null;
            if (fn) fn();
        }
    }

    readonly property Component _processFactory: Component {
        Process {
            id: proc
            property var onExitCb: null
            running: false
            onExited: (exitCode, exitStatus) => {
                const cb = proc.onExitCb;
                proc.onExitCb = null;
                proc.destroy();
                if (cb) cb(exitCode);
            }
        }
    }
}
