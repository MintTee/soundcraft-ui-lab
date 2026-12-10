#!/usr/bin/env bash
# Copy a layout into a new one and list it in layouts/layouts.js.
# Usage: tools/new-layout.sh <new-id> "<name>" [<copy-from-id>, default baseline]
set -euo pipefail
cd "$(dirname "$0")/.."
new=$1; name=$2; from=${3:-baseline}
[[ $new =~ ^[a-z0-9-]+$ ]] || { echo "id: lowercase letters, digits, dashes" >&2; exit 1; }
[ -d "layouts/$from" ] || { echo "no layout $from" >&2; exit 1; }
[ ! -e "layouts/$new" ] || { echo "layouts/$new exists" >&2; exit 1; }
cp -r "layouts/$from" "layouts/$new" && chmod u+w "layouts/$new"/*
python3 -I - "$new" "$name" <<'PY'
import json, sys
p = "layouts/layouts.js"; s = open(p).read()
end = s.rindex("];")
s = s[:end] + f'  {{ id: {json.dumps(sys.argv[1])}, name: {json.dumps(sys.argv[2])} }},\n' + s[end:]
open(p, "w").write(s)
PY
echo "layouts/$new created from $from"
