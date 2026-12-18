import QtQuick
import Quickshell.Io
import qs.Common
import qs.Services
import "../engine/settings.mjs" as SettingsMod

QtObject {
    id: root

    readonly property string defaultPath: SettingsMod.getDefaultSoundPath("alarm")
    readonly property bool playing: path !== ""
    property string path: ""
    property var activeProcess: null

    function stop() {
        const proc = activeProcess;
        activeProcess = null;
        path = "";
        if (proc)
            proc.running = false;
    }

    function play(target, settings) {
        const resolved = SettingsMod.resolveTestSoundPath(target, settings);
        stop();
        path = resolved;
        launch("pw-play", resolved);
        return resolved;
    }

    function launch(player, sound) {
        activeProcess = processFactory.createObject(root, { command: [player, sound] });
        if (activeProcess)
            activeProcess.running = true;
        else
            path = "";
    }

    readonly property Component processFactory: Component {
        Process {
            id: proc

            onExited: (exitCode, exitStatus) => {
                const current = root.activeProcess === proc;
                proc.destroy();
                if (!current)
                    return;
                root.activeProcess = null;
                if (exitCode === 0) {
                    root.path = "";
                } else if (command[0] === "pw-play") {
                    root.launch("paplay", command[1]);
                } else if (command[1] !== root.defaultPath) {
                    ToastService.showWarning(
                        I18n.trFor("dmsClock", "Could not play selected sound"),
                        I18n.trFor("dmsClock", "Falling back to default alert sound"),
                        "", "dmsClock"
                    );
                    root.launch("pw-play", root.defaultPath);
                } else {
                    root.path = "";
                    ToastService.showError(
                        I18n.trFor("dmsClock", "Audio preview failed"),
                        I18n.trFor("dmsClock", "Ensure pw-play or paplay is available"),
                        "", "dmsClock"
                    );
                }
            }
        }
    }
}
