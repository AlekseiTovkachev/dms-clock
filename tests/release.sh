#!/usr/bin/env bash
# Run inside a checkout with npm dependencies and the desktop prerequisites installed.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run check
git diff --exit-code HEAD -- engine/
bash tests/audio-fallback.sh
bash tests/daemon-notifications.sh
bash tests/daemon-dnd.sh
bash tests/daemon-suspend-resume.sh
bash tests/daemon-timezone-change.sh
bash tests/surfaces/run.sh "$@"
