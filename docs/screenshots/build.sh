#!/bin/bash
# build.sh: the sandbox, from nothing. A second Herdr's whole world in /var/tmp/hk-demo: a fake home
# with this repository's mods, the stage mod, settings, and seven fake projects.
# It deletes the sandbox that is there. Nothing of your own Herdr is read or touched.
# (The layout is made by shoot.sh once the sandbox's first start has written Herdr's own `main`.)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

for p in hc herdr-app node git python3 sips; do real "$p" >/dev/null || { echo "build: $p is not on your PATH"; exit 1; }; done

# A sandbox that still runs is stopped first (with the sandbox environment), then everything goes.
[ -x "$DEMO/bin/herdr-app" ] && quit_sandbox
rm -rf "${DEMO:?}"
mkdir -p "$DEMO/bin" "$DEMO/raw" "$DEMO/state" "$A/layouts" "$A/mods" "$D"

# The programs the sandbox uses, by link: the app and the core, and node for mods that start it.
for p in hc herdr-app node; do ln -sf "$(real "$p")" "$DEMO/bin/$p"; done
real herdr-core >/dev/null 2>&1 && ln -sf "$(real herdr-core)" "$DEMO/bin/herdr-core"
cp "$SHOTS/agent.sh" "$DEMO/agent.sh"

# ---- the fake home ----
for f in .zshenv .zprofile; do printf 'export PATH=%s/bin:$PATH\n' "$DEMO" > "$HOME/$f"; done
cat > "$HOME/.zshrc" <<'X'
PROMPT='%F{6}%1~%f %F{5}❯%f '
unsetopt beep
X
cat > "$HOME/.gitconfig" <<'X'
[user]
	name = Robin Vale
	email = robin@example.com
[init]
	defaultBranch = main
X

# ---- the app's home: this repository's mods as they are in the working folder ----
python3 "$REPO/scripts/sync-mods.py" --home "$A"
cp -R "$SHOTS/stage" "$A/mods/stage"
# The mods read nothing while Herdr is not the active app, and the sandbox's window never is one for
# long: its copies are told that it is.
grep -rlE '(window|app)\(\)\?\.active' "$A/mods" --include='*.js' | while read -r f; do
  sed -i '' -E \
    -e 's/(window|app)\(\)\?\.active === false/false/g' \
    -e 's/(window|app)\(\)\?\.active !== false/true/g' \
    -e 's/!(window|app)\(\)\?\.active/false/g' \
    -e 's/(window|app)\(\)\?\.active/true/g' "$f"
done
cat > "$A/settings.json" <<'X'
{
  "zoom": 1.0,
  "appearance": "dark",
  "telemetry": false,
  "sounds": { "enabled": false }
}
X
# As after a first start: without it the app says "Updated" in a corner for the whole run.
printf '{\n  "last_run": "%s",\n  "presented": []\n}\n' "$(herdr-app --version | awk '{ print $2 }')" > "$A/update-notes.json"
# Starts on Herdr's own `main` layout; shoot.sh switches to konf-demo once it has made it.
printf '%s\n' '{"layout":"main","frame.welcomed":"finished","agents.sort":"priority"}' > "$A/shared.json"
# The window opens with only a corner on screen, at the desktop's bottom right, out of the pointer's
# way (a pointer over the window leaves hover marks in the shots); shoot.sh minimizes it at once.
at=$(/usr/bin/osascript -e 'tell application "Finder" to get bounds of window of desktop' 2>/dev/null | awk -F', ' 'NF == 4 { print $3 - 120 ".0," $4 - 90 ".0" }' || true)
printf '{"state":"windowed","bounds":[%s,%s.0,%s.0]}\n' "${at:-60.0,40.0}" "$WIN_W" "$WIN_H" > "$A/window.json"

# ---- the fake projects: plain git repos ----
mkproject() { # <name> <readme line>
  mkdir -p "$D/$1" && cd "$D/$1" && git init -q
  printf '# %s\n\n%s\n' "$1" "$2" > README.md
  git add -A && git commit -q -m "chore: start $1"
}
mkproject atlas-api "The geocoding and tiles API."
mkproject nimbus-web "The Nimbus marketing site."
mkproject ledger "A command line ledger."
mkproject quarry "Columnar exports."
mkproject herdr-app "Notes on a Herdr setup."
mkproject fieldnotes "Field notes."
mkproject harbor "A small deploy tool."
echo "build: sandbox ready in $DEMO"
