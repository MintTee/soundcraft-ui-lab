#!/usr/bin/env bash
# Open your local copy in the default browser, before pushing anything.
# Usage: tools/preview.sh [layout-id, default opinionated]
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -c 'import pathlib,sys,webbrowser; webbrowser.open(pathlib.Path("index.html").resolve().as_uri() + "?layout=" + sys.argv[1])' "${1:-opinionated}"
