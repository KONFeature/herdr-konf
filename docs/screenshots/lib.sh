# lib.sh: where the sandbox is, its environment, and the helpers the other scripts use. Source it
# (bash) BEFORE any `herdr-app` or `hc` command. After it, both talk to the sandbox, never to your own
# Herdr: the sandbox has its own core (HC_SESSION), home, app home and state.
#
# Adapted from herdr-powertools' docs/screenshots/lib.sh (Apache-2.0).

SHOTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"   # this folder
REPO="$(cd "$SHOTS/../.." && pwd)"                      # the setup the pictures are of
DEMO=${HK_SHOTS_DIR:-/var/tmp/hk-demo}                  # short: a unix socket path is 103 bytes at most
PHYS=$(cd "$(dirname "$DEMO")" && pwd -P)/$(basename "$DEMO")
A=$PHYS/home/.config/herdr-app                          # the sandbox's app home
D=$PHYS/home/Developer                                  # its fake projects
SESSION=${HK_SHOTS_SESSION:-hkdemo}
WIN_W=1500 WIN_H=960                                    # the window, in points (the screen may cut the height); a shot has twice the pixels on Retina

# The real programs are found with your own PATH, before it is replaced below.
export REAL_PATH="${REAL_PATH:-$PATH}"
real() { env PATH="$REAL_PATH" /usr/bin/which "$1"; }

# ---- the sandbox environment: nothing of your own Herdr is reachable from here ----
export HOME=$PHYS/home HC_SESSION=$SESSION HERDR_APP_HOME=$A
export XDG_STATE_HOME=$DEMO/state XDG_CONFIG_HOME=$PHYS/home/.config XDG_DATA_HOME=$PHYS/home/.local/share XDG_CACHE_HOME=$PHYS/home/.cache
export HERDR_APP_NO_SOUND=1 HERDR_TELEMETRY=0 DO_NOT_TRACK=1
# The sandbox's own bin comes first, then the system's: not your ~/.local/bin.
export PATH=$DEMO/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
unset HC_TERMINAL_SOCKET HC_TERMINAL_ID HC_SOCKET HC_SCOPE HC_RUNTIME __CFBundleIdentifier
unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL

# Stops a script that would talk to anything but the sandbox.
sandbox_env_ok() {
  [ "$HERDR_APP_HOME" = "$A" ] && [ "$HC_SESSION" = "$SESSION" ] && [ "$HOME" = "$PHYS/home" ] \
    && [ -z "${HC_TERMINAL_SOCKET:-}${HC_TERMINAL_ID:-}${HC_SOCKET:-}${__CFBundleIdentifier:-}" ] \
    || { echo "lib: the sandbox environment is not in place; refusing to run" >&2; return 1; }
}
sandbox_env_ok || return 1 2>/dev/null || exit 1

nap() { perl -e "select(undef,undef,undef,$1)"; }

# confirm_layout <name>: `herdr-app status` must answer from the sandbox, with the layout <name>.
# Run it before the first `herdr-app do` of a run: a window of your own would say its own layout.
confirm_layout() {
  sandbox_env_ok || return 1
  local got
  got=$(herdr-app status | python3 -c 'import json, sys; print(json.load(sys.stdin).get("layout"))')
  [ "$got" = "$1" ] || { echo "lib: status says layout '$got', expected the sandbox's '$1': stopping" >&2; return 1; }
}

h() { sandbox_env_ok && herdr-app do "$@" >/dev/null; }

# draw [times]: make the app draw. In the background it draws nothing by itself, and a mod takes a
# request left in shared state only when it draws: a shot makes it draw.
draw() { local i; for i in $(seq 1 "${1:-4}"); do herdr-app shot "$DEMO/raw/.draw.png" >/dev/null 2>&1; nap 0.5; done; }

# stage '<json steps>': run steps inside the app through the stage mod (stage/main.js lists them).
stage() { sandbox_env_ok && printf '%s' "$1" > "$A/stage.json" && herdr-app do mod.open '{"name":"stage"}' >/dev/null; }

# req '<json steps>' [draws]: stage them, then draw so that the mods take them while they are fresh.
# Steps the stage mod could not read or run are said, not passed over.
req() {
  stage "$1"; nap 0.4; draw "${2:-5}"
  python3 -c 'import json, sys
e = json.load(open(sys.argv[1])).get("stage.error")
if e: print("stage:", e, "in", sys.argv[2][:160], file=sys.stderr)' "$A/shared.json" "$1"
}

# shot <name>: the window, as it is drawn, into raw/<name>.png.
shot() { draw 2; herdr-app shot "$DEMO/raw/$1.png" >/dev/null && echo "shot $1"; }

# quit_sandbox: close the sandbox's window and stop the sandbox's core, with the sandbox environment only.
# Each step may fail (nothing runs), and a caller under `set -e` must not stop for that.
quit_sandbox() {
  sandbox_env_ok || return 1
  herdr-app do app.quit >/dev/null 2>&1 || true
  nap 2.5
  # Terminals outlive the core (and the next start finds them live): end the sandbox's own first.
  local t
  for t in $(hc ls --json 2>/dev/null | python3 -c 'import json, sys; [print(t["address"]) for t in json.load(sys.stdin)["terminals"]]' 2>/dev/null); do
    hc kill "$t" >/dev/null 2>&1 || true
  done
  hc server stop --json >/dev/null 2>&1 || true
}
