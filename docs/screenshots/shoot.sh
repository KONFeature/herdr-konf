#!/bin/bash
# shoot.sh: retake the three gallery pictures, from nothing, in one command:
#   build the sandbox, start its window (minimized), make the layout, stage the scene, shoot,
#   crop into the three images, quit the sandbox and stop its core.
# Everything runs with lib.sh's sandbox environment; your own Herdr is never asked anything.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

"$SHOTS/build.sh"

# ---- start ----
"$SHOTS/launch.sh" &
LAUNCHED=$!
trap 'kill $LAUNCHED 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do herdr-app status >/dev/null 2>&1 && break; nap 0.7; done
# Before any `herdr-app do`: the answering window must be the sandbox's, on the layout it started with.
confirm_layout main
# Confirmed: whatever happens next, the sandbox's window and core are closed at the end.
trap 'quit_sandbox' EXIT
# Out of the way, and out of the pointer's: a shot shows the window as well when it is minimized.
# Asked twice: the first may come before the window is there.
h window.minimize; nap 2; h window.minimize

# Herdr's first start wrote its own `main` layout. konf-demo is that layout with our two mods in the
# `spaces` and `agents` blocks (and the agents list a bit more room).
for _ in $(seq 1 30); do [ -f "$A/layouts/main.json" ] && break; nap 0.5; done
python3 - "$A/layouts/main.json" "$A/layouts/konf-demo.json" <<'P'
import json, sys
layout = json.load(open(sys.argv[1]))
mods = {"spaces": "spaces-sidebar", "agents": "mark-agents-unread"}
weights = {"spaces": 2, "agents": 3}  # the agents list is the taller one: it has the nested rows
def walk(node):
    if node.get("id") in mods:
        node["content"] = {**node.get("content", {}), "mod": mods[node["id"]]}
        node["size"] = {"weight": weights[node["id"]]}
        mods.pop(node["id"])
    for child in node.get("children", []):
        walk(child)
walk(layout)
assert not mods, f"layout has no block for {sorted(mods)}"
layout["id"] = "konf-demo"
json.dump(layout, open(sys.argv[2], "w"), indent=2)
P
h layout.switch '{"name":"konf-demo"}'; nap 2
confirm_layout konf-demo

# ---- the scene ----
# What a start brings back are plain shells: close them all.
for id in $(herdr-app ls | python3 -c 'import json, sys; [print(s["id"]) for s in json.load(sys.stdin)["spaces"]]'); do
  h space.close "{\"id\":\"$id\",\"confirmed\":true}"
done

# new_space <name> <variant>: a space on that project, running the stand-in Pi agent; prints its id.
new_space() {
  herdr-app do space.new --name "$1" --folder "$D/$1" --focus "${3:-false}" \
    --argv "[\"sh\",\"$DEMO/agent.sh\",\"$2\"]" | python3 -c 'import json, sys; d = json.load(sys.stdin); print(d.get("space") or sys.exit(d))'
}
S_ATLAS=$(new_space atlas-api workflow true)   # the shown space: a background workflow with children
S_NIMBUS=$(new_space nimbus-web scout)         # a foreground child
S_LEDGER=$(new_space ledger blocked)           # a blocked record: under "Needs you"
S_HERDR=$(new_space herdr-app done)            # finishes while nobody looks: drawn as done
S_QUARRY=$(new_space quarry idle)
nap 9

# Two pinned spaces that are closed: records for ids that no longer exist, in the folders' lists, so
# they are drawn dimmed with a pin icon. (Shapes: docs/agents/spaces-sidebar.md, pins.js, model.js.)
GHOST1=spc00000000000000000000000000000a1
GHOST2=spc00000000000000000000000000000a2
STEPS=$(python3 - "$D" "$S_ATLAS" "$S_NIMBUS" "$S_LEDGER" "$S_HERDR" "$S_QUARRY" "$GHOST1" "$GHOST2" <<'P'
import json, sys
d, atlas, nimbus, ledger, herdr, quarry, g1, g2 = sys.argv[1:]
pin = lambda name: {"name": name, "named": True, "folder": f"{d}/{name}", "machine": None, "color": "ansi5"}
print(json.dumps([
    {"shared": ["space.pins", {g1: pin("fieldnotes"), g2: pin("harbor")}]},
    {"shared": ["space.folders", {"root": [
        {"id": "f1", "name": "Open source", "folded": False, "on": None, "spaces": [atlas, herdr, g1]},
        {"id": "f2", "name": "Clients", "folded": False, "on": None, "spaces": [nimbus, ledger, g2]},
        quarry], "projects": {}}]},
    {"shared": ["agents.unread", {}]},
]))
P
)
req "$STEPS" 4
h layout.hide '{"id":"panel"}'; h layout.resize '{"id":"sidebar","px":300}'
h space.select "{\"id\":\"$S_ATLAS\"}"; nap 2
herdr-app status | python3 -c 'import json, sys; d = json.load(sys.stdin); print("layout", d.get("layout"), "zoom", d.get("zoom"), "errors", d.get("errors"))'

# ---- shoot ----
shot scene
mkdir -p "$DEMO/out"

# ---- crop ----
# crop <in> <out> <x> <y> <w> <h>: a part of the shot, in window points (the shot has more pixels on a
# Retina display), kept inside the shot. The boxes below are measured on a 1500 x 949 point window
# (zoom 1.0, sidebar 300 wide); a screen of another height moves the lists: look at the pictures.
crop() {
  local pw ph k args
  pw=$(sips -g pixelWidth "$1" | awk '/pixelWidth/ { print $2 }'); ph=$(sips -g pixelHeight "$1" | awk '/pixelHeight/ { print $2 }')
  args=$(python3 -c "
import sys
pw, ph, win_w = map(float, sys.argv[1:4]); k = pw / win_w
x, y, w, h = [round(float(v) * k) for v in sys.argv[4:8]]
y = max(y, 2)  # sips ignores a crop offset whose y is 0 (and centers the crop), and fails on 1
print(min(h, int(ph) - y - 1), min(w, int(pw) - x), y, x)" "$pw" "$ph" "$WIN_W" "$3" "$4" "$5" "$6")
  set -- "$1" "$2" $args
  sips -c "$3" "$4" --cropOffset "$5" "$6" "$1" --out "$2" >/dev/null
}
crop "$DEMO/raw/scene.png" "$REPO/preview.png" 0 0 700 949
crop "$DEMO/raw/scene.png" "$REPO/packages/spaces-sidebar/preview.png" 0 48 300 324
crop "$DEMO/raw/scene.png" "$REPO/packages/mark-agents-unread/preview.png" 0 384 300 470
echo "pictures written"
