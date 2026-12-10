#!/usr/bin/env bash
# Copy a layout into a new one and list it in layouts/layouts.js.
# Usage: tools/new-layout.sh <new-id> "<name>" "<your-github-name>" [<copy-from-id>, default baseline]
set -euo pipefail
cd "$(dirname "$0")/.."
[ $# -ge 3 ] || { grep '^# Usage' "tools/${0##*/}" >&2; exit 1; }
new=$1; name=$2; author=$3; from=${4:-baseline}
[[ $new =~ ^[a-z0-9-]+$ ]] || { echo "id: lowercase letters, digits, dashes" >&2; exit 1; }
[ -d "layouts/$from" ] || { echo "no layout $from" >&2; exit 1; }
[ ! -e "layouts/$new" ] || { echo "layouts/$new exists" >&2; exit 1; }
cp -r "layouts/$from" "layouts/$new" && chmod u+w "layouts/$new"/*
python3 -I - "$new" "$name" "$author" "$from" <<'PY'
import json, re, sys
p = "layouts/layouts.js"; s = open(p).read()
new, name, author, source = sys.argv[1:]
# A copy keeps the contributors of the layout it comes from (baseline's are not carried over).
found = re.search(r'id: "%s".*?by: (\[.*?\])' % re.escape(source), s)
by = json.loads(found.group(1)) if found and source != "baseline" else []
if author not in by: by.append(author)
end = s.rindex("];")
s = s[:end] + f'  {{ id: {json.dumps(new)}, name: {json.dumps(name)}, by: {json.dumps(by)} }},\n' + s[end:]
open(p, "w").write(s)
PY
echo "layouts/$new created from $from"
